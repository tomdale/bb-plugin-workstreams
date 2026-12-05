import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ComponentRef,
} from "react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

/**
 * Leading chevron for a `DisclosureTrigger`: one `ChevronRight` that turns
 * a quarter turn over 150ms when its trigger enters `data-state="open"`,
 * matching BB's `GitDiffCardHeader` rather than swapping icons on click.
 */
export function DisclosureChevron({ className }: { className?: string }) {
  return (
    <Icon
      name="ChevronRight"
      aria-hidden
      className={cn(
        "size-3.5 shrink-0 text-muted-foreground transition-[color,transform] duration-150 motion-reduce:transition-none group-hover/disclosure:text-foreground group-data-[state=open]/disclosure:rotate-90 group-data-[state=open]/disclosure:text-foreground",
        className,
      )}
    />
  );
}

/**
 * Standard Workstreams chevron disclosure built on BB's vendored
 * `@bb/collapsible`. Closed `DisclosureContent` unmounts its children by
 * default, keeping lazy diff/commit queries idle until expanded.
 */
export const Disclosure = Collapsible;

export const DisclosureTrigger = forwardRef<
  ComponentRef<typeof CollapsibleTrigger>,
  ComponentPropsWithoutRef<typeof CollapsibleTrigger> & {
    /** Overrides sizing or spacing on the leading rotating chevron. */
    chevronClassName?: string;
  }
>(function DisclosureTrigger(
  { className, chevronClassName, children, type = "button", ...props },
  ref,
) {
  return (
    <CollapsibleTrigger
      ref={ref}
      type={type}
      className={cn(
        "group/disclosure cursor-pointer text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        className,
      )}
      {...props}
    >
      <DisclosureChevron className={chevronClassName} />
      {children}
    </CollapsibleTrigger>
  );
});
DisclosureTrigger.displayName = "DisclosureTrigger";

export const DisclosureContent = CollapsibleContent;
