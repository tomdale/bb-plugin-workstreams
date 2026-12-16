import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import { Hint } from "../Hint.tsx";

/**
 * Shared 28px header action button surface used by thread header buttons
 * (Archive, Pin, Snooze).
 */
export const HEADER_ACTION_BUTTON_CLASS =
  "inline-flex h-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

export interface HeaderActionButtonProps extends Omit<
  ComponentPropsWithoutRef<"button">,
  "children"
> {
  /** Accessible button name; also used as the tooltip label unless `hint` overrides it. */
  label: string;
  /** Optional tooltip override; pass `null` to omit `<Hint>`. */
  hint?: string | null;
  hintSide?: "top" | "bottom" | "left" | "right";
  /** Highlights the button as active/toggled; pass `aria-pressed` for toggle buttons. */
  active?: boolean;
  /** Square 28×28 icon-only width by default; pass `false` for labeled or split buttons. */
  square?: boolean;
  children: ReactNode;
}

/**
 * Standard thread header icon action button with consistent 28px geometry,
 * active/pressed state, and `<Hint>` tooltip.
 */
export const HeaderActionButton = forwardRef<
  HTMLButtonElement,
  HeaderActionButtonProps
>(function HeaderActionButton(
  {
    label,
    hint,
    hintSide = "bottom",
    active = false,
    square = true,
    className,
    type = "button",
    children,
    ...rest
  },
  ref,
) {
  const button = (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      {...rest}
      className={cn(
        HEADER_ACTION_BUTTON_CLASS,
        square && "w-7",
        active &&
          "bg-foreground/[0.07] text-foreground hover:bg-foreground/[0.12]",
        className,
      )}
    >
      {children}
    </button>
  );

  const tooltip = hint === undefined ? label : hint;
  if (!tooltip) return button;
  return (
    <Hint label={tooltip} side={hintSide}>
      {button}
    </Hint>
  );
});
HeaderActionButton.displayName = "HeaderActionButton";
