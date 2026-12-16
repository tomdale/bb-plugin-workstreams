import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type CalloutTone =
  "neutral" | "info" | "warning" | "destructive" | "complete";

const TONE_CLASS: Record<CalloutTone, string> = {
  neutral: "border-border bg-muted/35 text-foreground",
  info: "border-(--ws-info-border) bg-(--ws-info-surface) text-foreground",
  warning:
    "border-(--ws-needs-input-border) bg-(--ws-needs-input-surface) text-foreground",
  destructive: "border-destructive/40 bg-destructive/10 text-foreground",
  complete:
    "border-(--ws-complete-border) bg-(--ws-complete-surface) text-foreground",
};

/**
 * Bordered, tinted status or notice banner with optional leading icon, title,
 * description, body content, and trailing action controls.
 */
export function Callout({
  tone = "neutral",
  title,
  description,
  icon,
  actions,
  compact = false,
  role = "status",
  className,
  children,
  ...rest
}: {
  tone?: CalloutTone;
  title?: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  compact?: boolean;
  className?: string;
  children?: ReactNode;
} & Omit<ComponentProps<"div">, "className" | "title" | "children">) {
  return (
    <div
      role={role}
      {...rest}
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border",
        compact
          ? "rounded-md px-3 py-2 text-xs"
          : "rounded-lg px-4 py-2.5 text-sm",
        TONE_CLASS[tone],
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        {icon ? <span className="mt-0.5 shrink-0">{icon}</span> : null}
        <div className="min-w-0 flex-1">
          {title ? (
            <p className="m-0 font-medium text-foreground">{title}</p>
          ) : null}
          {description ? (
            <p className="m-0 text-xs leading-relaxed text-muted-foreground">
              {description}
            </p>
          ) : null}
          {children}
        </div>
      </div>
      {actions ? (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}
