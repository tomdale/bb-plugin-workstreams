/**
 * The dialog shell shared by the debug prompts that start a thread: the
 * per-result "Debug in new thread" prompt and the window-level feedback
 * composer. It owns the header, the composer box around the textarea (with
 * slots for attachments and a toolbar), the footer note or error, and the
 * three footer buttons. Return starts a background thread, Shift+Return
 * inserts a newline (on a phone's soft keyboard Return always does), and
 * Cmd/Ctrl+Return starts the thread and opens it.
 */
import {
  type ClipboardEvent,
  type ComponentPropsWithoutRef,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogTitle,
} from "@/components/ui/dialog";
import { useIsCompactViewport } from "@/components/ui/hooks/use-compact-viewport";
import { usePointerCoarse } from "@/components/ui/hooks/use-pointer-coarse";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { DraftTextarea } from "../DraftTextarea.tsx";
import { InlineError } from "../primitives/index.ts";

export type DebugSubmitMode = "background" | "open";

export const isMac = () =>
  typeof navigator !== "undefined" &&
  /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent);

function StartingLabel() {
  return (
    <>
      <Icon
        name="Spinner"
        className="size-3.5 animate-spin motion-reduce:animate-none"
        aria-hidden
      />
      <span>Starting…</span>
    </>
  );
}

export function DebugPromptDialog({
  open,
  onOpenChange,
  dialogClassName,
  dialogData,
  overlayClassName,
  overlayProps,
  drawerContentClassName,
  icon,
  title,
  subtitle,
  textareaRef,
  textareaLabel,
  textareaClassName,
  placeholder,
  rows,
  value,
  onValueChange,
  onPaste,
  composerAttachments,
  composerFooter,
  error,
  footerNote,
  submittingMode,
  canSubmit,
  onSubmit,
}: {
  open: boolean;
  /** Called for every close request (Escape, outside click, Cancel). */
  onOpenChange: (open: boolean) => void;
  dialogClassName?: string;
  /** `data-*` attributes for the dialog surface. */
  dialogData: Record<`data-${string}`, string>;
  overlayClassName?: string;
  overlayProps?: ComponentPropsWithoutRef<typeof DialogOverlay> &
    Record<`data-${string}`, string | undefined>;
  drawerContentClassName?: string;
  icon: "Beaker" | "Bug";
  title: string;
  /** Muted line under the title, such as what the dialog is about. */
  subtitle?: ReactNode;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  textareaLabel: string;
  textareaClassName?: string;
  placeholder: string;
  rows: number;
  value: string;
  onValueChange: (value: string) => void;
  onPaste?: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  /** Rendered inside the composer box below the textarea. */
  composerAttachments?: ReactNode;
  /** Toolbar row at the bottom of the composer box. */
  composerFooter?: ReactNode;
  /** Replaces `footerNote` with an error when present. */
  error?: string | null;
  footerNote?: ReactNode;
  submittingMode: DebugSubmitMode | null;
  /** Whether either start button may run; Return and Cmd/Ctrl+Return honor it. */
  canSubmit: boolean;
  onSubmit: (mode: DebugSubmitMode) => void;
}) {
  const isCompactViewport = useIsCompactViewport();
  const pointerCoarse = usePointerCoarse();
  const softKeyboard = isCompactViewport && pointerCoarse;
  const submitting = submittingMode !== null;
  const submit = (mode: DebugSubmitMode) => {
    if (canSubmit) onSubmit(mode);
  };

  const onTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key !== "Enter" ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing
    ) {
      return;
    }
    if (event.metaKey || event.ctrlKey) {
      if (event.shiftKey || event.altKey) return;
      event.preventDefault();
      submit("open");
      return;
    }
    if (softKeyboard || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    submit("background");
  };

  // Cmd/Ctrl+Return from a footer button or the toolbar, not just the textarea.
  const onFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (
      event.key !== "Enter" ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.shiftKey ||
      event.altKey ||
      !(event.metaKey || event.ctrlKey)
    ) {
      return;
    }
    event.preventDefault();
    submit("open");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        {...dialogData}
        overlayClassName={overlayClassName}
        overlayProps={overlayProps}
        drawerContentClassName={drawerContentClassName}
        className={cn("max-w-lg gap-3", dialogClassName)}
        // The dialog is portaled but React events still bubble to whatever
        // rendered it (a row that navigates, a block that takes focus).
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          textareaRef.current?.focus();
        }}
      >
        <DialogHeader className="gap-1">
          <DialogTitle className="flex items-center gap-2 text-base">
            <Icon
              name={icon}
              className="size-4 text-muted-foreground"
              aria-hidden
            />
            <span>{title}</span>
          </DialogTitle>
          {subtitle ? (
            <DialogDescription className="truncate text-xs text-muted-foreground">
              {subtitle}
            </DialogDescription>
          ) : null}
        </DialogHeader>

        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
        <form
          className="flex flex-col gap-3"
          onKeyDown={onFormKeyDown}
          onSubmit={(event) => {
            event.preventDefault();
            submit("background");
          }}
        >
          <div className="overflow-hidden rounded-lg border border-border bg-background/50 focus-within:border-ring/50 focus-within:ring-1 focus-within:ring-ring/30">
            <DraftTextarea
              ref={textareaRef}
              aria-label={textareaLabel}
              rows={rows}
              value={value}
              disabled={submitting}
              placeholder={placeholder}
              onChange={(event) => onValueChange(event.target.value)}
              onKeyDown={onTextareaKeyDown}
              onPaste={onPaste}
              className={cn(
                "block max-h-60 min-h-20 w-full resize-y bg-transparent px-3 py-2.5 text-sm leading-relaxed text-foreground outline-none placeholder:text-muted-foreground max-md:pointer-coarse:text-base",
                textareaClassName,
              )}
            />
            {composerAttachments}
            {composerFooter}
          </div>

          {error ? (
            <InlineError>{error}</InlineError>
          ) : footerNote ? (
            <p className="text-xs text-muted-foreground">{footerNote}</p>
          ) : null}

          <DialogFooter className="gap-2 sm:justify-end">
            <Button
              type="button"
              variant="ghost"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!canSubmit}
              aria-keyshortcuts={isMac() ? "Meta+Enter" : "Control+Enter"}
              onClick={() => onSubmit("open")}
              className="gap-1.5"
            >
              {submittingMode === "open" ? (
                <StartingLabel />
              ) : (
                <>
                  <span>Start &amp; open</span>
                  <span
                    aria-hidden="true"
                    className="text-[11px] opacity-70 max-md:pointer-coarse:hidden"
                  >
                    {isMac() ? "⌘↵" : "Ctrl↵"}
                  </span>
                </>
              )}
            </Button>
            <Button
              type="submit"
              disabled={!canSubmit}
              aria-keyshortcuts="Enter"
              className="gap-1.5"
            >
              {submittingMode === "background" ? (
                <StartingLabel />
              ) : (
                <>
                  <span>Start thread</span>
                  <span
                    aria-hidden="true"
                    className="text-[11px] opacity-70 max-md:pointer-coarse:hidden"
                  >
                    ↵
                  </span>
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
