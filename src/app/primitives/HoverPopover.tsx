import {
  useEffect,
  useId,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import * as Popover from "@radix-ui/react-popover";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { cn } from "@/lib/utils";

const HOVER_OPEN_DELAY_MS = 160;
export const HOVER_CLOSE_DELAY_MS = 140;

export function isHoverPointer(
  event: { pointerType: string },
  allowPen = true,
): boolean {
  return (
    event.pointerType === "mouse" || (allowPen && event.pointerType === "pen")
  );
}

/**
 * Single-slot debounced hover timer that cleans itself up on unmount.
 * Shared across hover popovers and hover-opened menus.
 */
export function useHoverTimer(): {
  readonly cancel: () => void;
  readonly schedule: (fn: () => void, delayMs: number) => void;
} {
  const [timer] = useState(() => {
    let id: ReturnType<typeof setTimeout> | undefined;
    return {
      cancel: () => clearTimeout(id),
      schedule: (fn: () => void, delayMs: number) => {
        clearTimeout(id);
        id = setTimeout(fn, delayMs);
      },
    };
  });
  useEffect(() => timer.cancel, [timer]);
  return timer;
}

export interface HoverPopoverTrigger {
  readonly open: boolean;
  readonly close: () => void;
  readonly "aria-describedby": string | undefined;
  readonly onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerLeave: (event: PointerEvent<HTMLElement>) => void;
  readonly onFocus: (event: FocusEvent<HTMLElement>) => void;
  readonly onBlur: (event: FocusEvent<HTMLElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}

/**
 * Shared hover / focus popover anchored with `Popover.Anchor` (never
 * `Popover.Trigger`) so clicking the anchored link or button executes its
 * primary action directly without toggling the popover.
 *
 * `content` is invoked lazily only while open so closed anchors subscribe to
 * no clocks, stores, or RPC queries.
 */
export function HoverPopover({
  content,
  side = "top",
  align = "start",
  sideOffset = 6,
  collisionPadding = 10,
  openDelayMs = HOVER_OPEN_DELAY_MS,
  closeDelayMs = HOVER_CLOSE_DELAY_MS,
  allowPen = true,
  closeWhen = false,
  describeAnchor = true,
  contentClassName,
  children,
}: {
  content: ReactNode | (() => ReactNode);
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  collisionPadding?: number;
  openDelayMs?: number;
  closeDelayMs?: number;
  allowPen?: boolean;
  /** Immediately closes an open popover while true (e.g., when a sidebar fold leaves). */
  closeWhen?: boolean;
  /** Wires `aria-describedby` to the popover id while open (default true). */
  describeAnchor?: boolean;
  contentClassName?: string;
  children: (trigger: HoverPopoverTrigger) => ReactNode;
}) {
  const portalScope = usePortalScopeProps();
  const popoverId = useId();
  const [open, setOpen] = useState(false);
  const { cancel, schedule: scheduleTimer } = useHoverTimer();
  const schedule = (next: boolean, delay: number) =>
    scheduleTimer(() => setOpen(next), delay);

  const close = () => {
    cancel();
    setOpen(false);
  };

  if (closeWhen && open) {
    setOpen(false);
  }
  useEffect(() => {
    if (closeWhen) cancel();
  }, [closeWhen, cancel]);

  const trigger: HoverPopoverTrigger = {
    open,
    close,
    "aria-describedby": describeAnchor && open ? popoverId : undefined,
    onPointerEnter: (event) => {
      if (isHoverPointer(event, allowPen)) {
        schedule(true, open ? 0 : openDelayMs);
      }
    },
    onPointerLeave: (event) => {
      if (isHoverPointer(event, allowPen)) {
        schedule(false, closeDelayMs);
      }
    },
    onFocus: () => {
      cancel();
      setOpen(true);
    },
    onBlur: () => {
      close();
    },
    onKeyDown: (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    },
  };

  return (
    <Popover.Root open={open} onOpenChange={(next) => (next ? null : close())}>
      <Popover.Anchor asChild>{children(trigger)}</Popover.Anchor>
      {open ? (
        <Popover.Portal>
          <Popover.Content
            {...portalScope}
            id={describeAnchor ? popoverId : undefined}
            role="tooltip"
            side={side}
            align={align}
            sideOffset={sideOffset}
            collisionPadding={collisionPadding}
            className={cn("ws-pr-popover", contentClassName)}
            onPointerEnter={cancel}
            onPointerLeave={(event) => {
              if (isHoverPointer(event, allowPen)) {
                schedule(false, closeDelayMs);
              }
            }}
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            {typeof content === "function" ? content() : content}
          </Popover.Content>
        </Popover.Portal>
      ) : null}
    </Popover.Root>
  );
}

/**
 * Standard two-band hovercard layout inside `HoverPopover`: a primary content
 * body plus an optional quiet hairline-separated footer rail.
 */
export function HoverPopoverBody({
  footer,
  gap = "default",
  className,
  children,
}: {
  footer?: ReactNode;
  gap?: "default" | "none";
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col",
        gap === "default" && "gap-2.5",
        className,
      )}
    >
      {children}
      {footer ? (
        <div className="ws-pr-popover-section flex min-w-0 items-center justify-between gap-2 text-[11px] text-muted-foreground">
          {footer}
        </div>
      ) : null}
    </div>
  );
}

/** Hairline-separated section inside a `HoverPopoverBody`. */
export function HoverPopoverSection({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("ws-pr-popover-section", className)}>{children}</div>
  );
}
