import type { ReactNode, RefObject } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { Hint, KeyChip } from "../../primitives/index.ts";

/** Whether an event target is an editable field where Escape/single-key shortcuts belong to the field. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export type CardModalSize = "wide" | "medium";

const SIZE_CLASS: Record<CardModalSize, string> = {
  wide: "flex h-[min(92dvh,64rem)] w-[min(96vw,84rem)] max-w-[84rem] flex-col gap-0 overflow-hidden border-border bg-background p-0 sm:max-w-[84rem]",
  medium:
    "flex h-[min(85dvh,56rem)] w-[min(92vw,56rem)] max-w-4xl flex-col overflow-hidden border-(--ws-needs-input-border) bg-background p-4 sm:max-w-4xl",
};

/**
 * Shared expanded modal dialog shell for interactive workflow cards
 * (`PrReviewForm`, `ReviewTriageForm`, `PrApprovalForm`).
 *
 * Focuses `focusRef` on open (if provided), intercepts Escape while an active
 * submission hold is running (cancelling the hold instead of hiding the modal),
 * and leaves Escape inside editable inputs to the field itself.
 */
export function CardModalShell({
  open,
  onOpenChange,
  title,
  size = "wide",
  focusRef,
  holdRemainingRef,
  onCancelHold,
  guardTypingEscape = size === "wide",
  className,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Accessible dialog title rendered screen-reader-only inside `DialogTitle`. */
  title: string;
  size?: CardModalSize;
  focusRef?: RefObject<HTMLElement | null>;
  holdRemainingRef?: RefObject<number | null>;
  onCancelHold?: () => void;
  guardTypingEscape?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideCloseButton
        aria-describedby={undefined}
        onOpenAutoFocus={
          focusRef
            ? (event) => {
                event.preventDefault();
                focusRef.current?.focus({ preventScroll: true });
              }
            : undefined
        }
        onEscapeKeyDown={
          holdRemainingRef || guardTypingEscape
            ? (event) => {
                if (
                  holdRemainingRef &&
                  holdRemainingRef.current !== null &&
                  onCancelHold
                ) {
                  event.preventDefault();
                  onCancelHold();
                } else if (guardTypingEscape && isTypingTarget(event.target)) {
                  event.preventDefault();
                }
              }
            : undefined
        }
        className={cn(SIZE_CLASS[size], className)}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** Standard modal header close button with `Esc` shortcut hint. */
export function CardModalCloseButton({
  onClose,
  label = "Close",
  className,
}: {
  onClose: () => void;
  label?: string;
  className?: string;
}) {
  return (
    <Hint
      label={
        <>
          {label}
          <KeyChip variant="quiet">Esc</KeyChip>
        </>
      }
    >
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={label}
        onClick={onClose}
        className={cn(
          "size-7 text-muted-foreground hover:text-foreground",
          className,
        )}
      >
        <Icon name="X" className="size-4" aria-hidden />
      </Button>
    </Hint>
  );
}
