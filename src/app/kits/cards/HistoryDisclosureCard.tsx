import { useRef, useState, type ReactNode } from "react";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { cn } from "@/lib/utils";
import { useCollapsibleScrollAnchor } from "../../collapsibleScrollAnchor.ts";
import { DisclosureChevron } from "../../primitives/index.ts";

/** Standard resolved timeline history receipt card container. */
export const HISTORY_CARD_CLASS =
  "relative mx-auto my-2 w-full min-w-0 max-w-4xl rounded-lg border border-border bg-card/50 px-4 py-3 text-foreground";

/**
 * Collapsible timeline receipt card shared by `PrReviewHistoryCard`,
 * `ReviewTriageHistoryCard`, and `PrApprovalHistoryCard`.
 *
 * Preserves scroll reading position via `useCollapsibleScrollAnchor`, wires
 * BB's plugin portal scope attributes, and mounts `children` lazily only while
 * expanded.
 */
export function HistoryDisclosureCard({
  ariaLabel,
  eyebrow,
  status,
  statusClassName,
  title,
  meta,
  summaryContent,
  cardDataAttr,
  detailsDataAttr,
  questionResultSignature,
  className,
  detailsClassName,
  defaultExpanded = false,
  expanded: controlledExpanded,
  onExpandedChange,
  children,
}: {
  ariaLabel: string;
  eyebrow: ReactNode;
  status: ReactNode;
  statusClassName?: string;
  title?: ReactNode;
  meta?: ReactNode;
  /** Optional custom summary block replacing the default `title` + `meta` lines. */
  summaryContent?: ReactNode;
  /** Custom data attribute stamped on the card container (e.g. `data-ws-pr-review-history`). */
  cardDataAttr?: string;
  /** Custom data attribute stamped on the expanded details panel. */
  detailsDataAttr?: string;
  questionResultSignature?: string;
  className?: string;
  detailsClassName?: string;
  defaultExpanded?: boolean;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  children: ReactNode;
}) {
  const scope = usePortalScopeProps();
  const cardRef = useRef<HTMLDivElement>(null);
  useCollapsibleScrollAnchor(cardRef);
  const [uncontrolledExpanded, setUncontrolledExpanded] =
    useState(defaultExpanded);
  const expanded = controlledExpanded ?? uncontrolledExpanded;

  const toggle = () => {
    const next = !expanded;
    if (controlledExpanded === undefined) setUncontrolledExpanded(next);
    onExpandedChange?.(next);
  };

  const cardAttrs = cardDataAttr ? { [cardDataAttr]: "" } : undefined;
  const detailsAttrs = detailsDataAttr ? { [detailsDataAttr]: "" } : undefined;

  return (
    <div
      ref={cardRef}
      data-bb-plugin-root=""
      data-bb-plugin={scope["data-bb-plugin"]}
      {...cardAttrs}
      data-ws-question-result={questionResultSignature}
      className={cn(HISTORY_CARD_CLASS, className)}
      role="region"
      aria-label={ariaLabel}
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={toggle}
        className="flex w-full cursor-pointer items-start gap-2 rounded text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <DisclosureChevron open={expanded} className="mt-0.5 size-4" />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3 text-xs font-medium">
            <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
              {eyebrow}
            </span>
            <span className={cn("shrink-0", statusClassName)}>{status}</span>
          </span>
          {summaryContent ?? (
            <>
              {title ? (
                <span className="mt-1 line-clamp-1 block text-sm font-medium text-foreground [overflow-wrap:anywhere]">
                  {title}
                </span>
              ) : null}
              {meta ? (
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {meta}
                </span>
              ) : null}
            </>
          )}
        </span>
      </button>

      {expanded ? (
        <div
          {...detailsAttrs}
          className={cn(
            "mt-3 space-y-3 border-t border-border/60 pt-3",
            detailsClassName,
          )}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
