import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { DisclosureChevron } from "../Disclosure.tsx";
import { AnimatedCollapse } from "./disclosureMotion.tsx";

/**
 * Expandable row for diagnostic and activity lists: a full-width chevron toggle
 * button paired with optional trailing action controls and a lazy expanded
 * detail panel rendered only while `expanded` is true.
 */
export function ExpandableListRow({
  expanded,
  onToggle,
  header,
  actions,
  as = "li",
  className,
  headerClassName,
  bodyClassName,
  "data-row-id": dataRowId,
  children,
}: {
  expanded: boolean;
  onToggle: () => void;
  /** Main row content rendered inside the toggle button beside the rotating chevron. */
  header: ReactNode;
  /** Optional trailing controls rendered outside the toggle button (e.g. Refresh, External link). */
  actions?: ReactNode;
  as?: "li" | "div";
  className?: string;
  headerClassName?: string;
  bodyClassName?: string;
  "data-row-id"?: string;
  children: ReactNode;
}) {
  const inner = (
    <>
      <div className="flex min-w-0 items-center gap-2 px-3 py-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggle}
          className={cn(
            "flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
            headerClassName,
          )}
        >
          <DisclosureChevron open={expanded} />
          {header}
        </button>
        {actions ? (
          <div className="flex shrink-0 items-center gap-1">{actions}</div>
        ) : null}
      </div>
      <AnimatedCollapse open={expanded}>
        <div
          className={cn(
            "border-t border-border/50 bg-muted/20 px-3 py-2.5 text-xs",
            bodyClassName,
          )}
        >
          {children}
        </div>
      </AnimatedCollapse>
    </>
  );

  if (as === "div") {
    return (
      <div data-row-id={dataRowId} className={cn("min-w-0", className)}>
        {inner}
      </div>
    );
  }

  return (
    <li data-row-id={dataRowId} className={cn("min-w-0", className)}>
      {inner}
    </li>
  );
}
