import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { cn } from "@/lib/utils";
import {
  DraftTextarea,
  SectionHeading,
  SegmentedControl,
  TextButton,
  type SegmentedOption,
} from "../../primitives/index.ts";

export type MarkdownEditorView = "markdown" | "preview" | "edits";

/**
 * Shared Write / Preview / optional Diff Markdown editor panel used by review
 * replies, review summaries, and pull request descriptions.
 *
 * Keeps the header bar (heading, Reset action, view `SegmentedControl`) and
 * Escape-to-preview keyboard behavior consistent across workflow cards while
 * delegating preview and diff rendering to callers.
 */
export function MarkdownEditor<V extends string = MarkdownEditorView>({
  heading,
  headingId,
  viewLabel,
  view,
  onViewChange,
  viewOptions,
  value,
  onChange,
  textareaRef,
  textareaLabel,
  placeholder,
  maxLength,
  disabled = false,
  edited = false,
  onReset,
  resetLabel = "Reset",
  renderPreview,
  renderAlternateView,
  onEscapeView,
  onTextareaKeyDown,
  headerExtra,
  belowHeader,
  footer,
  containerClassName,
  textareaClassName,
  dataAttr,
}: {
  heading?: ReactNode;
  headingId?: string;
  viewLabel: string;
  view: V;
  onViewChange: (view: V) => void;
  viewOptions: readonly SegmentedOption<V>[];
  value: string;
  onChange: (value: string) => void;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  textareaLabel: string;
  placeholder?: string;
  maxLength?: number;
  disabled?: boolean;
  edited?: boolean;
  onReset?: () => void;
  resetLabel?: string;
  renderPreview: () => ReactNode;
  /** Renders any non-markdown, non-preview view (e.g. `"edits"` or `"revision"`). */
  renderAlternateView?: (view: V) => ReactNode;
  /** View switched to when pressing Escape inside the markdown textarea (defaults to `"preview"` if present). */
  onEscapeView?: V;
  onTextareaKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  headerExtra?: ReactNode;
  belowHeader?: ReactNode;
  footer?: ReactNode;
  containerClassName?: string;
  textareaClassName?: string;
  dataAttr?: string;
}) {
  const attrs = dataAttr ? { [dataAttr]: "" } : undefined;

  const handleViewChange = (next: V) => {
    onViewChange(next);
    if (next === "markdown") {
      requestAnimationFrame(() => textareaRef?.current?.focus());
    }
  };

  return (
    <div {...attrs}>
      {heading || headerExtra ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {heading ? (
              <SectionHeading variant="title" id={headingId}>
                {heading}
              </SectionHeading>
            ) : null}
            {edited && onReset ? (
              <TextButton disabled={disabled} onClick={onReset}>
                {resetLabel}
              </TextButton>
            ) : null}
            {headerExtra}
          </div>
          <SegmentedControl<V>
            label={viewLabel}
            variant="subtle"
            value={view}
            disabled={disabled}
            onChange={handleViewChange}
            options={viewOptions}
          />
        </div>
      ) : null}

      {belowHeader}

      <div
        className={cn(
          "mt-1.5 overflow-hidden rounded-lg border border-border bg-background/50 focus-within:border-ring/50 focus-within:ring-1 focus-within:ring-ring/30",
          containerClassName,
        )}
      >
        {view === "markdown" ? (
          <DraftTextarea
            ref={textareaRef}
            aria-label={textareaLabel}
            value={value}
            disabled={disabled}
            maxLength={maxLength}
            placeholder={placeholder}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              onTextareaKeyDown?.(event);
              if (event.defaultPrevented) return;
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                event.currentTarget.blur();
                if (onEscapeView !== undefined) onViewChange(onEscapeView);
              }
            }}
            className={cn(
              "block min-h-24 w-full resize-none bg-transparent px-3 py-2.5 font-mono text-[12.5px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground field-sizing-content",
              textareaClassName,
            )}
          />
        ) : view === "preview" ? (
          renderPreview()
        ) : (
          (renderAlternateView?.(view) ?? renderPreview())
        )}
        {footer}
      </div>
    </div>
  );
}
