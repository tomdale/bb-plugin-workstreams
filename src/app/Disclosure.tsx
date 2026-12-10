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
import { cn } from "@/lib/utils";

/**
 * Standard Workstreams disclosure chevron: one crisp 16×16 geometric chevron
 * (`strokeWidth=1.75`, 90° angle) that turns a quarter turn over 150ms when
 * opened, rather than swapping icons on click. Rendered as an inline vector
 * because BB's 24×24 Hugeicons `ChevronRight` scales down to a sub-pixel
 * 0.88px curved bracket at 14px.
 *
 * Works with every disclosure pattern in Workstreams:
 * - Inside `DisclosureTrigger` (`group/disclosure` + Radix `data-state="open"`)
 * - Driven by React state via `open` (controlled buttons and cards)
 * - Inside native `<details>` by passing `group-open/<name>:rotate-90` in `className`
 */
export function DisclosureChevron({
  open,
  className,
}: {
  /** Explicit expanded state when not driven by `DisclosureTrigger` or `<details>`. */
  open?: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-icon="ChevronRight"
      className={cn(
        "size-3.5 shrink-0 text-muted-foreground transition-[color,rotate] duration-150 motion-reduce:transition-none group-hover/disclosure:text-foreground group-data-[state=open]/disclosure:rotate-90 group-data-[state=open]/disclosure:text-foreground",
        open && "rotate-90",
        className,
      )}
    >
      <path d="M6 3.75 10.25 8 6 12.25" />
    </svg>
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
