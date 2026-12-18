import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useState,
  type ComponentPropsWithoutRef,
  type ComponentRef,
} from "react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import {
  AnimatedCollapse,
  canAnimateDisclosures,
} from "./primitives/disclosureMotion.tsx";

const DisclosureOpenContext = createContext<boolean>(false);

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
 * `@bb/collapsible`. Tracks open state for `DisclosureContent` so every
 * disclosure animates open and closed smoothly via `AnimatedCollapse` while
 * keeping closed children unmounted (preserving lazy diff/commit queries).
 */
export const Disclosure = forwardRef<
  ComponentRef<typeof Collapsible>,
  ComponentPropsWithoutRef<typeof Collapsible>
>(function Disclosure(
  { open: openProp, defaultOpen = false, onOpenChange, ...props },
  ref,
) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const open = openProp !== undefined ? openProp : uncontrolledOpen;
  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (openProp === undefined) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [openProp, onOpenChange],
  );

  return (
    <DisclosureOpenContext.Provider value={open}>
      <Collapsible
        ref={ref}
        open={open}
        onOpenChange={handleOpenChange}
        {...props}
      />
    </DisclosureOpenContext.Provider>
  );
});
Disclosure.displayName = "Disclosure";

export const DisclosureTrigger = forwardRef<
  ComponentRef<typeof CollapsibleTrigger>,
  ComponentPropsWithoutRef<typeof CollapsibleTrigger> & {
    /** Overrides sizing or spacing on the rotating chevron. */
    chevronClassName?: string;
    /** Placement of the rotating chevron relative to children (default `"start"`). */
    chevronPosition?: "start" | "end" | "none";
  }
>(function DisclosureTrigger(
  {
    className,
    chevronClassName,
    chevronPosition = "start",
    children,
    type = "button",
    ...props
  },
  ref,
) {
  const open = useContext(DisclosureOpenContext);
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
      {chevronPosition === "start" ? (
        <DisclosureChevron open={open} className={chevronClassName} />
      ) : null}
      {children}
      {chevronPosition === "end" ? (
        <DisclosureChevron open={open} className={chevronClassName} />
      ) : null}
    </CollapsibleTrigger>
  );
});
DisclosureTrigger.displayName = "DisclosureTrigger";

export const DisclosureContent = forwardRef<
  ComponentRef<typeof CollapsibleContent>,
  ComponentPropsWithoutRef<typeof CollapsibleContent>
>(function DisclosureContent(
  { className, style, children, forceMount, ...props },
  ref,
) {
  const open = useContext(DisclosureOpenContext);
  const [present, setPresent] = useState(open);
  const [prevOpen, setPrevOpen] = useState(open);
  if (prevOpen !== open) {
    setPrevOpen(open);
    if (open) {
      setPresent(true);
    } else if (!canAnimateDisclosures()) {
      setPresent(false);
    }
  }

  if (forceMount) {
    return (
      <CollapsibleContent
        ref={ref}
        forceMount
        className={className}
        style={style}
        {...props}
      >
        {children}
      </CollapsibleContent>
    );
  }

  return (
    <CollapsibleContent ref={ref} forceMount hidden={!present} {...props}>
      <AnimatedCollapse open={open} onPresenceChange={setPresent}>
        {className || style ? (
          <div className={className} style={style}>
            {children}
          </div>
        ) : (
          children
        )}
      </AnimatedCollapse>
    </CollapsibleContent>
  );
});
DisclosureContent.displayName = "DisclosureContent";
