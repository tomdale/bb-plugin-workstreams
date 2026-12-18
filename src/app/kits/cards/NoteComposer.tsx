import type {
  ClipboardEvent,
  KeyboardEvent,
  ReactNode,
  RefObject,
} from "react";
import { cn } from "@/lib/utils";
import { DraftTextarea } from "../../primitives/index.ts";

/**
 * Shared bordered note composer box wrapping `DraftTextarea` with optional
 * header bar (e.g. feedback scope selector), attachment chips, and footer
 * controls. Used across workflow cards for optional notes, feedback, and
 * discuss replies.
 */
export function NoteComposer({
  value,
  onChange,
  ariaLabel,
  placeholder,
  disabled = false,
  rows = 3,
  maxLength,
  showCountFrom,
  textareaRef,
  onKeyDown,
  onPaste,
  header,
  headerClassName,
  attachments,
  footer,
  footerClassName,
  dataAttr,
  className,
  textareaClassName,
}: {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  placeholder?: string;
  disabled?: boolean;
  rows?: number;
  maxLength?: number;
  /** Shows a quiet character count once `value.length >= showCountFrom`. */
  showCountFrom?: number;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste?: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  header?: ReactNode;
  headerClassName?: string;
  attachments?: ReactNode;
  footer?: ReactNode;
  footerClassName?: string;
  dataAttr?: string;
  className?: string;
  textareaClassName?: string;
}) {
  const attrs = dataAttr ? { [dataAttr]: "" } : undefined;
  const showCount =
    maxLength !== undefined &&
    showCountFrom !== undefined &&
    value.length >= showCountFrom;

  return (
    <div
      {...attrs}
      className={cn(
        "overflow-hidden rounded-lg border border-border bg-background/50 focus-within:border-ring/50 focus-within:ring-1 focus-within:ring-ring/30",
        className,
      )}
    >
      {header ? (
        <div
          className={cn(
            "flex min-w-0 items-center justify-between gap-2 border-b border-border/70 px-3 py-1.5 text-xs",
            headerClassName,
          )}
        >
          {header}
        </div>
      ) : null}
      <DraftTextarea
        ref={textareaRef}
        aria-label={ariaLabel}
        rows={rows}
        value={value}
        disabled={disabled}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        className={cn(
          "block max-h-40 min-h-14 w-full resize-y bg-transparent px-3 py-2.5 text-[14px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground max-md:pointer-coarse:text-base",
          textareaClassName,
        )}
      />
      {attachments}
      {showCount || footer ? (
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 border-t border-border/70 px-2.5 py-1.5 text-xs",
            footerClassName,
          )}
        >
          <div className="flex min-w-0 items-center gap-1.5">{footer}</div>
          {showCount ? (
            <span className="ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground">
              {value.length} / {maxLength}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
