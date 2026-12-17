import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { FOOTER_BUTTON_CLASS } from "../../primitives/index.ts";

export interface CardActionFooterHold {
  /** Message displayed while the undoable submit hold is counting down. */
  label: ReactNode;
  onUndo: () => void;
  buttonClassName?: string;
}

/**
 * Standardized recessed action footer band for docked cards and expanded
 * workflow modals. Splits secondary/navigation actions on the left from
 * status and primary actions on the right, with optional undoable submit-hold
 * countdown chrome.
 */
export function CardActionFooter({
  left,
  right,
  status,
  hold,
  variant = "modal",
  className,
  leftClassName,
  rightClassName,
}: {
  left?: ReactNode;
  right?: ReactNode;
  status?: ReactNode;
  hold?: CardActionFooterHold | null;
  /** `"modal"` draws a full-bleed padded footer bar; `"card"` pulls flush inside a padded card (`-mx-4 -mb-3`). */
  variant?: "modal" | "card" | "docked";
  className?: string;
  leftClassName?: string;
  rightClassName?: string;
}) {
  const variantClass =
    variant === "modal"
      ? "shrink-0 border-t border-border/70 bg-surface-recessed px-5 py-2.5"
      : variant === "docked"
        ? "shrink-0 border-t border-border/70 bg-surface-recessed px-4 py-2"
        : "-mx-4 -mb-3 mt-3 rounded-b-[calc(var(--radius-lg,0.5rem)-1px)] border-t border-border/70 bg-surface-recessed px-4 py-2";

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2",
        variantClass,
        className,
      )}
    >
      <div className={cn("flex min-w-0 items-center gap-1.5", leftClassName)}>
        {left}
      </div>
      <div
        className={cn(
          "ml-auto flex flex-wrap items-center justify-end gap-2",
          rightClassName,
        )}
      >
        {hold ? (
          <>
            <span
              role="status"
              aria-live="polite"
              className="text-xs font-medium text-foreground"
            >
              {hold.label}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className={cn(
                "bg-background/60",
                hold.buttonClassName ?? FOOTER_BUTTON_CLASS,
              )}
              onClick={hold.onUndo}
            >
              Undo
            </Button>
          </>
        ) : (
          <>
            {status}
            {right}
          </>
        )}
      </div>
    </div>
  );
}
