/**
 * Settled-hover thread detail popover for sidebar thread rows.
 *
 * Waits for pointer movement over a row to pause (`ROW_POPOVER_SETTLE_MS`) so
 * sweeping across the sidebar never flashes popovers, defers to interactive
 * row controls (PR badges, Pin / Snooze / Archive buttons, disclosure chevrons)
 * so their popovers and menus never collide, and closes immediately on clicks,
 * drags, context menus, sidebar scrolls, and fold exits.
 *
 * Uses `Popover.Anchor` (never `Popover.Trigger`) with zero extra DOM wrappers
 * and mounts `ThreadPopoverBody` only while open, keeping idle rows free of
 * store and clock subscriptions.
 */
import {
  useEffect,
  useId,
  useState,
  type PointerEvent,
  type ReactNode,
  type WheelEvent,
} from "react";
import * as Popover from "@radix-ui/react-popover";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { STATUS_LABEL, threadStatus } from "../../domain/presentation.ts";
import type { WorkView } from "../../domain/status.ts";
import {
  ThreadPopoverBody,
  type ThreadChipTone,
} from "../thread/ThreadPopover.tsx";
import { useFoldPhase } from "./Fold.tsx";
import type { RowLocation } from "./rows.ts";

/** Pause after pointer movement stops before opening a sidebar row card. */
export const ROW_POPOVER_SETTLE_MS = 450;
/** Pointer travel (px) that counts as movement rather than trackpad jitter. */
export const ROW_POPOVER_MOVE_PX = 4;
/** Close delay after the pointer leaves the row or card. */
export const ROW_POPOVER_CLOSE_MS = 140;
/** Shorter close window when moving onto an interactive child control. */
export const ROW_POPOVER_CHILD_CLOSE_MS = 100;

const INTERACTIVE_CHILD_SELECTOR =
  "[data-pr-badge], .ws-row-actions, .ws-disclosure, button";

const isHoverPointer = (event: { pointerType: string }) =>
  event.pointerType === "mouse" || event.pointerType === "pen";

const isInteractiveChild = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest(INTERACTIVE_CHILD_SELECTOR) !== null;

/** Keeps at most one sidebar thread row hover card open at a time. */
let activeRow: { token: object; close: () => void } | null = null;

export type SidebarThreadPopoverTrigger = {
  readonly open: boolean;
  readonly popoverId: string | undefined;
  readonly onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerLeave: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  readonly onContextMenu: () => void;
  readonly onWheel: (event: WheelEvent<HTMLElement>) => void;
};

function deriveSidebarThreadStatus(
  thread: PluginSidebarThread,
  work: WorkView | undefined,
): { tone: ThreadChipTone; statusLabel: string | null } {
  if (thread.isArchived) {
    return { tone: "muted", statusLabel: "Archived" };
  }
  const view = work ?? { kind: "none" as const };
  const status =
    threadStatus(thread, view) ??
    (thread.status === "active" || thread.status === "stopping"
      ? "working"
      : null);
  return {
    tone: status ?? "muted",
    statusLabel: status ? STATUS_LABEL[status] : null,
  };
}

function createRowHoverController(setOpen: (next: boolean) => void) {
  const token = {};
  let isOpen = false;
  let openTimer: ReturnType<typeof setTimeout> | undefined;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  let lastPoint: { x: number; y: number } | null = null;
  let suppressedAfterPress = false;
  let scrollListening = false;
  let contentElement: HTMLDivElement | null = null;

  const clearTimers = () => {
    if (openTimer !== undefined) {
      clearTimeout(openTimer);
      openTimer = undefined;
    }
    if (closeTimer !== undefined) {
      clearTimeout(closeTimer);
      closeTimer = undefined;
    }
  };

  const handleWindowScroll = (event: Event) => {
    const target = event.target;
    if (
      target instanceof Node &&
      contentElement &&
      contentElement.contains(target)
    ) {
      return;
    }
    lastPoint = null;
    closeNow();
  };

  const attachScroll = () => {
    if (scrollListening || typeof window === "undefined") return;
    scrollListening = true;
    window.addEventListener("scroll", handleWindowScroll, {
      capture: true,
      passive: true,
    });
  };

  const detachScroll = () => {
    if (!scrollListening || typeof window === "undefined") return;
    scrollListening = false;
    window.removeEventListener("scroll", handleWindowScroll, true);
  };

  const closeNow = () => {
    clearTimers();
    detachScroll();
    if (activeRow?.token === token) activeRow = null;
    if (isOpen) {
      isOpen = false;
      setOpen(false);
    }
  };

  const openNow = () => {
    openTimer = undefined;
    if (closeTimer !== undefined) {
      clearTimeout(closeTimer);
      closeTimer = undefined;
    }
    if (activeRow && activeRow.token !== token) {
      activeRow.close();
    }
    activeRow = { token, close: closeNow };
    if (!isOpen) {
      isOpen = true;
      setOpen(true);
    }
    attachScroll();
  };

  const scheduleOpen = () => {
    if (closeTimer !== undefined) {
      clearTimeout(closeTimer);
      closeTimer = undefined;
    }
    if (openTimer !== undefined) clearTimeout(openTimer);
    attachScroll();
    openTimer = setTimeout(openNow, ROW_POPOVER_SETTLE_MS);
  };

  const scheduleClose = (delay: number) => {
    if (openTimer !== undefined) {
      clearTimeout(openTimer);
      openTimer = undefined;
    }
    if (!isOpen) {
      detachScroll();
      return;
    }
    if (closeTimer !== undefined) clearTimeout(closeTimer);
    closeTimer = setTimeout(closeNow, delay);
  };

  const cancelPendingClose = () => {
    if (closeTimer !== undefined) {
      clearTimeout(closeTimer);
      closeTimer = undefined;
    }
  };

  const suppress = (point?: { x: number; y: number }) => {
    suppressedAfterPress = true;
    lastPoint = point ?? null;
    closeNow();
  };

  return {
    setContentElement: (el: HTMLDivElement | null) => {
      contentElement = el;
    },
    closeNow,
    cancelPendingClose,
    scheduleClose,
    suppress,
    handlePointerEnter: (
      event: PointerEvent<HTMLElement>,
      leaving: boolean,
    ) => {
      if (leaving || !isHoverPointer(event)) return;
      suppressedAfterPress = false;
      if (isInteractiveChild(event.target)) {
        if (isOpen) scheduleClose(ROW_POPOVER_CHILD_CLOSE_MS);
        else {
          clearTimers();
          detachScroll();
        }
        return;
      }
      lastPoint = { x: event.clientX, y: event.clientY };
      if (isOpen) {
        cancelPendingClose();
      } else {
        scheduleOpen();
      }
    },
    handlePointerMove: (event: PointerEvent<HTMLElement>, leaving: boolean) => {
      if (leaving || !isHoverPointer(event)) return;
      if (isInteractiveChild(event.target)) {
        lastPoint = null;
        if (isOpen) scheduleClose(ROW_POPOVER_CHILD_CLOSE_MS);
        else {
          clearTimers();
          detachScroll();
        }
        return;
      }
      if (isOpen) {
        cancelPendingClose();
        return;
      }
      const next = { x: event.clientX, y: event.clientY };
      const moved =
        lastPoint === null ||
        Math.hypot(next.x - lastPoint.x, next.y - lastPoint.y) >=
          ROW_POPOVER_MOVE_PX;
      if (moved) {
        lastPoint = next;
        suppressedAfterPress = false;
        scheduleOpen();
      } else if (!suppressedAfterPress && openTimer === undefined) {
        scheduleOpen();
      }
    },
    handlePointerLeave: (event: PointerEvent<HTMLElement>) => {
      if (!isHoverPointer(event)) return;
      lastPoint = null;
      suppressedAfterPress = false;
      scheduleClose(ROW_POPOVER_CLOSE_MS);
    },
  };
}

export function SidebarThreadPopover({
  thread,
  placement,
  depth,
  work,
  workstreamName,
  hasDraft = false,
  rotatedUpNext = false,
  children,
}: {
  thread: PluginSidebarThread;
  placement?: RowLocation;
  depth: number;
  work?: WorkView;
  workstreamName?: string | null;
  hasDraft?: boolean;
  rotatedUpNext?: boolean;
  children: (trigger: SidebarThreadPopoverTrigger) => ReactNode;
}) {
  const portalScope = usePortalScopeProps();
  const popoverId = useId();
  const leaving = useFoldPhase() === "leave";
  const [open, setOpen] = useState(false);
  const [controller] = useState(() => createRowHoverController(setOpen));

  if (leaving && open) {
    setOpen(false);
  }
  useEffect(() => {
    if (leaving) controller.closeNow();
  }, [leaving, controller]);

  useEffect(() => controller.closeNow, [controller]);

  const trigger: SidebarThreadPopoverTrigger = {
    open,
    popoverId: open ? popoverId : undefined,
    onPointerEnter: (event) => controller.handlePointerEnter(event, leaving),
    onPointerMove: (event) => controller.handlePointerMove(event, leaving),
    onPointerLeave: controller.handlePointerLeave,
    onPointerDown: (event) =>
      controller.suppress({ x: event.clientX, y: event.clientY }),
    onContextMenu: () => controller.suppress(),
    onWheel: () => controller.suppress(),
  };

  const showUpNextReason =
    placement === "up-next" && depth === 0 && !thread.parentThreadId;

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => (next ? null : controller.closeNow())}
    >
      <Popover.Anchor asChild>{children(trigger)}</Popover.Anchor>
      {open ? (
        <Popover.Portal>
          <Popover.Content
            {...portalScope}
            ref={controller.setContentElement}
            id={popoverId}
            role="tooltip"
            data-ws-sidebar-thread-popover=""
            side="right"
            align="start"
            sideOffset={8}
            collisionPadding={10}
            className="ws-pr-popover"
            onPointerEnter={controller.cancelPendingClose}
            onPointerLeave={(event) => {
              if (isHoverPointer(event))
                controller.scheduleClose(ROW_POPOVER_CLOSE_MS);
            }}
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <SidebarThreadPopoverContent
              thread={thread}
              work={work}
              workstreamName={workstreamName}
              hasDraft={hasDraft}
              showUpNextReason={showUpNextReason}
              rotatedUpNext={rotatedUpNext}
            />
          </Popover.Content>
        </Popover.Portal>
      ) : null}
    </Popover.Root>
  );
}

function SidebarThreadPopoverContent({
  thread,
  work,
  workstreamName,
  hasDraft,
  showUpNextReason,
  rotatedUpNext,
}: {
  thread: PluginSidebarThread;
  work?: WorkView;
  workstreamName?: string | null;
  hasDraft: boolean;
  showUpNextReason: boolean;
  rotatedUpNext: boolean;
}) {
  const { tone, statusLabel } = deriveSidebarThreadStatus(thread, work);
  return (
    <ThreadPopoverBody
      threadId={thread.id}
      thread={thread}
      title={thread.displayTitle}
      tone={tone}
      statusLabel={statusLabel}
      workstreamName={workstreamName}
      hasDraft={hasDraft}
      showUpNextReason={showUpNextReason}
      rotatedUpNext={rotatedUpNext}
    />
  );
}
