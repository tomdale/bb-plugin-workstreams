import type { CSSProperties } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Zero-height floating restore pill anchored at the bottom-right edge of a
 * thread pane when a recap, question, or PR review card is collapsed. Takes no
 * layout space of its own.
 */
export function FloatingRestorePill({
  label,
  onClick,
  toneClassName = "text-(--ws-needs-input-text)",
  error,
  anchorStyle,
  className,
}: {
  label: string;
  onClick: () => void;
  /** Semantic text-color class controlling the leading status dot via `bg-current`. */
  toneClassName?: string;
  /** Optional screen-reader alert announced alongside the pill. */
  error?: string | null;
  anchorStyle?: CSSProperties;
  className?: string;
}) {
  return (
    <div
      className={cn("relative mx-auto h-0 w-full max-w-4xl", className)}
      style={anchorStyle}
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="absolute bottom-3 right-1 h-8 gap-2 rounded-full border-border bg-background px-3.5 text-xs font-medium text-foreground shadow-md hover:bg-accent max-md:pointer-coarse:h-10"
        onClick={onClick}
      >
        <span
          aria-hidden="true"
          className={cn("size-1.5 rounded-full bg-current", toneClassName)}
        />
        {label}
      </Button>
      {error ? (
        <p role="alert" className="sr-only">
          {error}
        </p>
      ) : null}
    </div>
  );
}
