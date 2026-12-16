import type { Ref } from "react";
import { cn } from "@/lib/utils";

export type PaginationVariant = "sidebar" | "home";

/**
 * Paired "Show N more" / "Show less" pagination controls for truncated thread
 * lists (sidebar bands, sidebar preview, and phone Home Up Next).
 */
export function PaginationControls({
  nextCount,
  expanded,
  onMore,
  onLess,
  variant = "sidebar",
  as = "div",
  paddingLeft,
  toneClass = "text-muted-foreground hover:text-foreground",
  moreRef,
  lessRef,
  moreLabel,
  lessLabel = "Show less",
  className,
}: {
  nextCount: number;
  expanded: boolean;
  onMore: () => void;
  onLess: () => void;
  variant?: PaginationVariant;
  /** Wrapper element for `sidebar` mode (`"li"` inside a `<ul>`, `"div"` otherwise). */
  as?: "div" | "li";
  paddingLeft?: number;
  toneClass?: string;
  moreRef?: Ref<HTMLButtonElement>;
  lessRef?: Ref<HTMLButtonElement>;
  moreLabel?: string;
  lessLabel?: string;
  className?: string;
}) {
  const hasMore = nextCount > 0;
  if (!hasMore && !expanded) return null;

  const resolvedMoreLabel = moreLabel ?? `Show ${nextCount} more`;

  if (variant === "home") {
    return (
      <button
        ref={expanded ? lessRef : moreRef}
        type="button"
        className={cn("ws-home-more ws-needs-input-text", className)}
        aria-expanded={expanded}
        onClick={expanded ? onLess : onMore}
      >
        {expanded ? lessLabel : resolvedMoreLabel}
      </button>
    );
  }

  const fullControlClass = cn(
    "min-w-0 flex-1 cursor-pointer rounded-md py-0.5 pr-2 text-left text-[12px] transition-[color,padding] hover:bg-sidebar-accent/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sidebar-ring",
    toneClass,
  );
  const compactLessClass = cn(
    "shrink-0 cursor-pointer rounded-md px-2 py-0.5 text-[12px] transition-colors hover:bg-sidebar-accent/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sidebar-ring",
    toneClass,
  );

  const insetStyle = paddingLeft !== undefined ? { paddingLeft } : undefined;

  const buttons = (
    <>
      {hasMore ? (
        <button
          ref={moreRef}
          type="button"
          onClick={onMore}
          className={fullControlClass}
          style={insetStyle}
        >
          {resolvedMoreLabel}
        </button>
      ) : null}
      {expanded ? (
        <button
          ref={lessRef}
          type="button"
          onClick={onLess}
          className={hasMore ? compactLessClass : fullControlClass}
          style={hasMore ? undefined : insetStyle}
        >
          {lessLabel}
        </button>
      ) : null}
    </>
  );

  if (as === "li") {
    return (
      <li className={cn("flex list-none items-center gap-1", className)}>
        {buttons}
      </li>
    );
  }

  return (
    <div className={cn("flex items-center gap-1", className)}>{buttons}</div>
  );
}
