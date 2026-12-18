import type { ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Icon } from "@/components/ui/icon";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { cn } from "@/lib/utils";

type Stoppable = { stopPropagation(): void };
const stop = (event: Stoppable) => event.stopPropagation();

/**
 * Keeps drawer events from reaching whatever the drawer was opened from (a row
 * that navigates, a composer that submits on Enter). React events bubble
 * through portals, so the drawer stops them itself. Focus events are left
 * alone so Radix's focus trap continues working, and Escape runs in capture.
 */
const CONTAIN_CONTENT = {
  onClick: stop,
  onDoubleClick: stop,
  onContextMenu: stop,
  onPointerDown: stop,
  onPointerUp: stop,
  onMouseDown: stop,
  onMouseUp: stop,
  onKeyDown: stop,
  onKeyUp: stop,
};

/** Overlay pointer/mouse downs must reach the document so clicking outside closes the drawer. */
const CONTAIN_OVERLAY = {
  onClick: stop,
  onDoubleClick: stop,
  onContextMenu: stop,
  onPointerUp: stop,
  onMouseUp: stop,
};

export type DrawerWidth = "md" | "lg" | "xl";

const WIDTH_CLASS: Record<DrawerWidth, string> = {
  md: "max-w-[480px]",
  lg: "max-w-[640px]",
  xl: "max-w-[760px]",
};

const DrawerTitle = DialogPrimitive.Title;

/**
 * Standard drawer header bar with optional leading icon, accessible
 * `DrawerTitle`, optional subtitle, and a built-in Radix close button.
 */
export function DrawerHeader({
  icon,
  title,
  subtitle,
  closeLabel = "Close",
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  closeLabel?: string;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "flex shrink-0 items-start gap-3 border-b border-border px-4 py-3",
        className,
      )}
    >
      {icon}
      <div className="min-w-0 flex-1">
        <DrawerTitle className="truncate text-sm font-semibold">
          {title}
        </DrawerTitle>
        {subtitle ? (
          <p className="text-xs text-muted-foreground">{subtitle}</p>
        ) : null}
      </div>
      <DialogPrimitive.Close className="-mr-1.5 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring">
        <Icon name="X" aria-hidden className="size-4" />
        <span className="sr-only">{closeLabel}</span>
      </DialogPrimitive.Close>
    </header>
  );
}

/**
 * Right-edge slide-over drawer built on Radix Dialog with portal event
 * containment and optional explicit `returnFocus` when opened from a custom
 * trigger.
 */
export function Drawer({
  open,
  onOpenChange,
  returnFocus,
  width = "xl",
  className,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where focus goes on close when the drawer has no Radix trigger to return to. */
  returnFocus?: () => void;
  width?: DrawerWidth;
  className?: string;
  children: ReactNode;
}) {
  const scope = usePortalScopeProps();
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          {...scope}
          {...CONTAIN_OVERLAY}
          className="fixed inset-0 z-50 bg-(--ws-scrim) data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0"
        />
        <DialogPrimitive.Content
          {...scope}
          {...CONTAIN_CONTENT}
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            if (!returnFocus) return;
            event.preventDefault();
            returnFocus();
          }}
          className={cn(
            "fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-border bg-background text-foreground shadow-2xl outline-none duration-200 data-[state=open]:animate-in data-[state=open]:slide-in-from-right data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right motion-reduce:animate-none",
            WIDTH_CLASS[width],
            className,
          )}
        >
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
