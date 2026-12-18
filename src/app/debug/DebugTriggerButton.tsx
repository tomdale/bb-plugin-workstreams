/**
 * The button the debug UI adds beside an AI-generated result: icon-only by
 * default, or a bordered labeled button when `text` is given. It opens a
 * dialog or pane, so it carries the popup semantics and stops its events from
 * reaching the rows, banners, and composers around it.
 */
import { forwardRef, type ComponentPropsWithoutRef } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { Hint } from "../Hint.tsx";
import { ActionButton } from "../primitives/index.ts";
import type { TRACE_ICON } from "../workstream-icon.ts";

export type DebugTriggerIcon = "Beaker" | "Bug" | typeof TRACE_ICON;

export interface DebugTriggerButtonProps extends Omit<
  ComponentPropsWithoutRef<"button">,
  "title" | "children" | "onClick" | "aria-label"
> {
  icon: DebugTriggerIcon;
  /** Accessible name (when icon-only) and tooltip. */
  label: string;
  /** Visible button label; renders a bordered labeled button when provided. */
  text?: string;
  /** Whether the opened dialog or pane is showing. */
  expanded: boolean;
  /** Marks the button busy and pulses its icon while work is in flight. */
  busy?: boolean;
  onOpen: () => void;
}

export const DebugTriggerButton = forwardRef<
  HTMLButtonElement,
  DebugTriggerButtonProps
>(function DebugTriggerButton(
  {
    icon,
    label,
    text,
    expanded,
    busy = false,
    onOpen,
    className,
    disabled,
    ...rest
  },
  ref,
) {
  const handlers = {
    // Rows and banners around it navigate, drag, toggle, or focus on these.
    onPointerDown: (event: { stopPropagation(): void }) =>
      event.stopPropagation(),
    onMouseDown: (event: { stopPropagation(): void }) =>
      event.stopPropagation(),
    onClick: (event: { preventDefault(): void; stopPropagation(): void }) => {
      event.preventDefault();
      event.stopPropagation();
      onOpen();
    },
  };
  const state = {
    "aria-haspopup": "dialog" as const,
    "aria-expanded": expanded,
    "aria-busy": busy || undefined,
    disabled,
  };

  const iconNode = (
    <Icon
      name={icon}
      aria-hidden
      className={cn(
        "size-3.5 shrink-0",
        text && "text-muted-foreground",
        busy && "animate-pulse motion-reduce:animate-none",
      )}
    />
  );

  const control = text ? (
    <ActionButton
      ref={ref}
      variant="outline"
      size="sm"
      {...rest}
      {...state}
      {...handlers}
      className={cn(
        "justify-center font-medium whitespace-nowrap text-foreground aria-expanded:bg-state-hover",
        className,
      )}
    >
      {iconNode}
      <span>{text}</span>
    </ActionButton>
  ) : (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      {...rest}
      {...state}
      {...handlers}
      className={cn(
        "inline-flex size-[22px] shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-inherit opacity-55 hover:bg-current/10 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring aria-expanded:opacity-100 disabled:cursor-default disabled:opacity-100",
        className,
      )}
    >
      {iconNode}
    </button>
  );

  return !text || label !== text ? (
    <Hint label={label}>{control}</Hint>
  ) : (
    control
  );
});
