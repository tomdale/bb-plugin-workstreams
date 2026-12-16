import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";

export type SwitchSize = "xs" | "sm" | "md";
export type SwitchTone = "primary" | "needs-input";

export interface SwitchProps extends Omit<
  ComponentPropsWithoutRef<"button">,
  "onChange" | "type" | "role" | "aria-checked" | "aria-label" | "title"
> {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Accessible name announced to assistive technology. */
  label: string;
  /** Optional visible inline text rendered beside the track inside the button. */
  visibleLabel?: ReactNode;
  size?: SwitchSize;
  tone?: SwitchTone;
}

const TRACK_SIZE_CLASS: Record<SwitchSize, string> = {
  xs: "h-[14px] w-[24px]",
  sm: "h-4 w-7",
  md: "h-[18px] w-[32px]",
};

const THUMB_SIZE_CLASS: Record<SwitchSize, string> = {
  xs: "size-[10px]",
  sm: "size-3",
  md: "size-3.5",
};

function thumbTranslateClass(size: SwitchSize, checked: boolean): string {
  if (size === "xs")
    return checked ? "translate-x-[12px]" : "translate-x-[2px]";
  if (size === "sm")
    return checked ? "translate-x-[12px]" : "translate-x-[1px]";
  return checked ? "translate-x-[15px]" : "translate-x-[2px]";
}

/**
 * Boolean toggle switch. Renders a standalone pill track by default, or an
 * inline labeled switch button when `visibleLabel` is supplied (such as the
 * Up Next "Auto" header switch).
 */
export const Switch = forwardRef<HTMLButtonElement, SwitchProps>(
  function Switch(
    {
      checked,
      onChange,
      label,
      visibleLabel,
      size = "sm",
      tone = "primary",
      disabled = false,
      className,
      onClick,
      ...rest
    },
    ref,
  ) {
    const handleClick: SwitchProps["onClick"] = (event) => {
      onClick?.(event);
      if (!event.defaultPrevented && !disabled) onChange(!checked);
    };

    const checkedTrack =
      tone === "needs-input"
        ? "border-transparent bg-[var(--ws-needs-input-band)]"
        : "border-transparent bg-primary";
    const uncheckedTrack =
      tone === "needs-input"
        ? "border-transparent bg-muted-foreground/35"
        : "ws-switch-off border-transparent bg-muted-foreground/35";
    const thumbColor =
      tone === "needs-input"
        ? "bg-background shadow-xs"
        : "bg-primary-foreground shadow-sm";

    if (visibleLabel !== undefined) {
      return (
        <button
          ref={ref}
          type="button"
          role="switch"
          aria-label={label}
          aria-checked={checked}
          data-state={checked ? "checked" : "unchecked"}
          disabled={disabled}
          onClick={handleClick}
          {...rest}
          className={cn(
            "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-none transition-colors hover:bg-sidebar-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
            checked
              ? tone === "needs-input"
                ? "ws-needs-input-text"
                : "text-foreground"
              : "text-muted-foreground",
            className,
          )}
        >
          <span>{visibleLabel}</span>
          <span
            aria-hidden="true"
            className={cn(
              "relative inline-flex shrink-0 items-center rounded-full border transition-colors duration-150 motion-reduce:transition-none",
              TRACK_SIZE_CLASS[size],
              checked ? checkedTrack : uncheckedTrack,
            )}
          >
            <span
              className={cn(
                "pointer-events-none rounded-full transition-transform duration-150 ease-out motion-reduce:transition-none",
                THUMB_SIZE_CLASS[size],
                thumbColor,
                thumbTranslateClass(size, checked),
              )}
            />
          </span>
        </button>
      );
    }

    return (
      <button
        ref={ref}
        type="button"
        role="switch"
        aria-label={label}
        aria-checked={checked}
        data-state={checked ? "checked" : "unchecked"}
        disabled={disabled}
        onClick={handleClick}
        {...rest}
        className={cn(
          "relative inline-flex shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed",
          TRACK_SIZE_CLASS[size],
          checked ? checkedTrack : uncheckedTrack,
          className,
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none rounded-full transition-transform motion-reduce:transition-none",
            THUMB_SIZE_CLASS[size],
            thumbColor,
            thumbTranslateClass(size, checked),
          )}
        />
      </button>
    );
  },
);
Switch.displayName = "Switch";
