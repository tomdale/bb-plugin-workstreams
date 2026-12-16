import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SpendState } from "../../domain/usage.ts";
import { Callout } from "../primitives/Callout.tsx";
import { pausedText, warningText } from "./text.ts";

/**
 * Displays the active spend-limit state: a destructive Callout banner with
 * pause reasons, reset time, Resume, and optional Adjust limits; or a single
 * warning status line when a warning threshold is reached.
 */
export function SpendStatusBanner({
  state,
  onResume,
  resuming,
  onAdjustLimits,
  compact = false,
  className,
}: {
  state: SpendState | null;
  onResume: () => void;
  resuming: boolean;
  onAdjustLimits?: () => void;
  compact?: boolean;
  className?: string;
}) {
  if (!state) return null;
  const paused = pausedText(state);
  if (paused) {
    return (
      <Callout
        tone="destructive"
        compact={compact}
        className={className}
        title="Model calls are paused"
        description={`${paused.reasons.join(" ")} ${paused.ends}`}
        actions={
          <>
            {onAdjustLimits ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onAdjustLimits}
              >
                Adjust limits
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={resuming}
              onClick={onResume}
            >
              Resume
            </Button>
          </>
        }
      />
    );
  }

  const warning = warningText(state);
  return warning ? (
    <p
      role="status"
      className={cn(
        "m-0 text-(--warning-text)",
        compact ? "text-[13px]" : "text-xs",
        className,
      )}
    >
      {warning}
    </p>
  ) : null;
}
