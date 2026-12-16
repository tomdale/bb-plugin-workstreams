import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type EmptyStateVariant = "centered" | "inline" | "dashed";

/**
 * Standard empty-state copy block across lists, pages, and pickers.
 *
 * - `centered` (default): centered muted message for empty tables/lists.
 * - `inline`: left-aligned compact message for sub-sections.
 * - `dashed`: bordered dashed panel for top-level views (e.g. Todos).
 */
export function EmptyState({
  children,
  description,
  action,
  variant = "centered",
  className,
  ...rest
}: {
  children: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  variant?: EmptyStateVariant;
  className?: string;
} & Omit<ComponentProps<"div">, "className" | "children">) {
  return (
    <div
      {...rest}
      className={cn(
        variant === "dashed" &&
          "rounded-lg border border-dashed border-border/80 px-4 py-8 text-center text-xs text-muted-foreground",
        variant === "centered" &&
          "py-8 text-center text-xs text-muted-foreground",
        variant === "inline" && "py-3 text-xs text-muted-foreground",
        className,
      )}
    >
      <p className="m-0">{children}</p>
      {description ? (
        <p className="m-0 mt-1 text-muted-foreground/80">{description}</p>
      ) : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}
