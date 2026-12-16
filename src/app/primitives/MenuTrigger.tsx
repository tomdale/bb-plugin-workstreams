import { forwardRef, type ComponentPropsWithoutRef } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

export type MenuTriggerSize = "xs" | "sm";

const SIZE_CLASS: Record<MenuTriggerSize, { button: string; icon: string }> = {
  xs: { button: "size-6", icon: "size-3.5" },
  sm: { button: "size-7", icon: "size-4" },
};

export interface MenuTriggerProps extends Omit<
  ComponentPropsWithoutRef<"button">,
  "title" | "children"
> {
  label: string;
  size?: MenuTriggerSize;
  /** Stops `pointerDown` propagation so menu triggers on draggable rows never initiate a drag. */
  stopPointerDown?: boolean;
}

/**
 * Standard horizontal-ellipsis (`MoreHorizontal`) trigger button for dropdown
 * action menus across sidebar sections, rows, and overview cards.
 */
export const MenuTrigger = forwardRef<HTMLButtonElement, MenuTriggerProps>(
  function MenuTrigger(
    {
      label,
      size = "sm",
      stopPointerDown = false,
      type = "button",
      className,
      onPointerDown,
      ...rest
    },
    ref,
  ) {
    const dims = SIZE_CLASS[size];
    return (
      <button
        ref={ref}
        type={type}
        aria-label={label}
        onPointerDown={(event) => {
          if (stopPointerDown) event.stopPropagation();
          onPointerDown?.(event);
        }}
        {...rest}
        className={cn(
          "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring data-[state=open]:bg-state-hover data-[state=open]:text-foreground disabled:cursor-default disabled:opacity-50",
          dims.button,
          className,
        )}
      >
        <Icon name="MoreHorizontal" aria-hidden className={dims.icon} />
      </button>
    );
  },
);
MenuTrigger.displayName = "MenuTrigger";
