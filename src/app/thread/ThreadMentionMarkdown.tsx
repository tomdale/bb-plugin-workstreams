/**
 * Shared inline-text and Markdown renderers that turn `@thread:<id>` mentions
 * and bare `thr_<id>` thread references (including single-mention inline code
 * spans) into Workstreams' interactive `ThreadChip` pills across every surface.
 */
import { Fragment, memo } from "react";
import { Markdown } from "@get-bb/plugin-sdk/app";
import { cn } from "@/lib/utils";
import { splitInlineThreadMentions } from "../../domain/threadMentions.ts";
import {
  formatQuestionText,
  parseQuestionDetailsBlocks,
} from "../question/question-markdown.ts";
import { ThreadChip } from "./ThreadChip.tsx";

const DEFAULT_INLINE_CLASS =
  "!text-inherit !text-[length:inherit] !leading-[inherit] [&_p]:!text-inherit [&_p]:!m-0 [&_strong]:!text-inherit [&_strong]:!font-semibold [&_*]:!text-[length:inherit] [&_*]:!leading-[inherit] [&_code]:!rounded [&_code]:!px-1 [&_code]:!py-px [&_code]:!text-[0.923em] [&_code]:!text-foreground";

const HEADING_CLASS: Record<1 | 2 | 3 | 4 | 5 | 6, string> = {
  1: "mt-2 mb-1 font-semibold first:mt-0 last:mb-0",
  2: "mt-2 mb-1 font-semibold first:mt-0 last:mb-0",
  3: "mt-2 mb-1 font-semibold first:mt-0 last:mb-0",
  4: "mt-2 mb-1 font-semibold first:mt-0 last:mb-0",
  5: "mt-2 mb-1 font-semibold first:mt-0 last:mb-0",
  6: "mt-2 mb-1 font-semibold first:mt-0 last:mb-0",
};

/**
 * Renders plain text with `@thread:<id>` mentions and bare `thr_<id>` thread
 * ids (including single-mention backtick spans) drawn as interactive
 * `ThreadChip` pills.
 */
export const ThreadMentionText = memo(function ThreadMentionText({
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
            hash={part.hash}
            fallback={part.threadId}
            inline
          />
        ),
      )}
    </>
  );
});

/**
 * Renders a single line of inline Markdown while keeping thread mentions
 * outside `<Markdown>` so they render as Workstreams' status-tinted
 * `ThreadChip` pills with hover popovers.
 */
export const ThreadMentionInlineMarkdown = memo(
  function ThreadMentionInlineMarkdown({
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
                hash={part.hash}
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
  },
);

/**
 * Renders multi-line Markdown while keeping fenced code blocks literal and
 * turning `@thread:<id>` mentions and bare `thr_<id>` references in paragraphs,
 * flat lists, headings, and blockquotes into interactive `ThreadChip` pills.
 */
export const ThreadMentionMarkdown = memo(function ThreadMentionMarkdown({
  content,
  className,
  inlineClassName = DEFAULT_INLINE_CLASS,
  preserveSoftBreaks = false,
}: {
  content: string;
  className?: string;
  inlineClassName?: string;
  preserveSoftBreaks?: boolean;
}) {
  const blocks = parseQuestionDetailsBlocks(content, { preserveSoftBreaks });
  if (!blocks) {
    return (
      <Markdown
        content={preserveSoftBreaks ? formatQuestionText(content) : content}
        className={className}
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
              className={cn(className, "mb-1.5 last:mb-0")}
            />
          );
        }
        if (block.kind === "heading") {
          const Tag = `h${block.level}` as const;
          return (
            <Tag key={index} className={HEADING_CLASS[block.level]}>
              <ThreadMentionInlineMarkdown
                content={block.text}
                className={inlineClassName}
              />
            </Tag>
          );
        }
        if (block.kind === "blockquote") {
          return (
            <blockquote
              key={index}
              className="mb-1.5 border-l-2 border-border pl-3 text-muted-foreground last:mb-0"
            >
              {block.lines.map((line, lineIndex) => (
                <Fragment key={lineIndex}>
                  {lineIndex > 0 ? <br /> : null}
                  <ThreadMentionInlineMarkdown
                    content={line}
                    className={inlineClassName}
                  />
                </Fragment>
              ))}
            </blockquote>
          );
        }
        if (block.kind === "paragraph") {
          return (
            <div key={index} className="mb-1.5 last:mb-0">
              {block.lines.map((line, lineIndex) => (
                <Fragment key={lineIndex}>
                  {lineIndex > 0 ? <br /> : null}
                  <ThreadMentionInlineMarkdown
                    content={line}
                    className={inlineClassName}
                  />
                </Fragment>
              ))}
            </div>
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
                    <ThreadMentionInlineMarkdown
                      content={line}
                      className={inlineClassName}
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
