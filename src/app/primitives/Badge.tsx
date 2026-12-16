import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type BadgeTone =
  | "neutral"
  | "muted"
  | "info"
  | "complete"
  | "waiting"
  | "needsInput"
  | "blocked"
  | "failed";

export type BadgeSize = "xs" | "sm";

const TONE_CLASS: Record<BadgeTone, string> = {
  neutral: "bg-muted/50 text-foreground/85 border-border/70",
  muted: "bg-muted/50 text-muted-foreground border-border/70",
  info: "bg-(--ws-info-surface) text-(--ws-info-text) border-(--ws-info-border)",
  complete:
    "bg-(--ws-complete-surface) text-(--ws-complete-text) border-(--ws-complete-border)",
  waiting:
    "bg-(--ws-waiting-surface) text-(--ws-waiting-text) border-(--ws-waiting-border)",
  needsInput:
    "bg-(--ws-needs-input-surface) text-(--ws-needs-input-text) border-(--ws-needs-input-border)",
  blocked:
    "bg-(--ws-blocked-surface) text-(--ws-blocked-text) border-(--ws-blocked-border)",
  failed:
    "bg-(--ws-failed-surface) text-(--ws-failed-text) border-(--ws-failed-border)",
};

const SIZE_CLASS: Record<BadgeSize, string> = {
  xs: "h-4 rounded px-1 text-[10px]",
  sm: "h-5 rounded px-1.5 text-[11px]",
};

/**
 * Compact semantic status or metadata badge styled strictly from Workstreams
 * semantic state tokens (`src/app/theme/tokens.css`).
 */
export function Badge({
  tone = "muted",
  size = "sm",
  className,
  children,
  ...rest
}: {
  tone?: BadgeTone;
  size?: BadgeSize;
  className?: string;
  children: ReactNode;
} & Omit<ComponentProps<"span">, "className" | "children">) {
  return (
    <span
      {...rest}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 border font-medium leading-none whitespace-nowrap",
        SIZE_CLASS[size],
        TONE_CLASS[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
