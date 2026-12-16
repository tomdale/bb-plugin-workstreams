import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Hint } from "../Hint.tsx";

/**
 * Shared footer button sizing for workflow approval and review cards so
 * phone touch targets and desktop text size match across every card footer.
 */
export const FOOTER_BUTTON_CLASS =
  "text-[13px] max-sm:px-2.5 max-md:pointer-coarse:h-11";

export type ActionButtonVariant =
  | "primary"
  | "default"
  | "secondary"
  | "outline"
  | "ghost"
  | "subtle"
  | "destructive"
  | "link";

export type ActionButtonSize = "xs" | "sm" | "md" | "lg";

const ACTION_SIZE_CLASS: Record<ActionButtonSize, string> = {
  xs: "h-6 gap-1 rounded-md px-2 text-xs leading-tight",
  sm: "h-7 gap-1.5 rounded-md px-2.5 text-xs",
  md: "h-8 gap-1.5 rounded-md px-3 text-xs",
  lg: "h-9 gap-2 rounded-md px-4 text-sm",
};

const ACTION_VARIANT_MAP: Record<
  ActionButtonVariant,
  {
    base:
      "default" | "destructive" | "outline" | "secondary" | "ghost" | "link";
    extra?: string;
  }
> = {
  primary: {
    base: "default",
    extra: "bg-primary text-primary-foreground hover:bg-primary/90",
  },
  default: { base: "default" },
  secondary: { base: "secondary" },
  outline: { base: "outline", extra: "border-border" },
  ghost: {
    base: "ghost",
    extra: "text-muted-foreground hover:text-foreground",
  },
  subtle: {
    base: "outline",
    extra: "border-border/70 bg-background/60 text-foreground",
  },
  destructive: { base: "destructive" },
  link: { base: "link" },
};

export interface ActionButtonProps extends Omit<
  ComponentPropsWithoutRef<"button">,
  "title"
> {
  variant?: ActionButtonVariant;
  size?: ActionButtonSize;
}

/**
 * Thin wrapper over the vendored `@bb/button` adding Workstreams' compact
 * `xs` (24px) and `sm` (28px) button scales plus `primary` and `subtle`
 * variants, defaulting `type="button"`.
 */
export const ActionButton = forwardRef<HTMLButtonElement, ActionButtonProps>(
  function ActionButton(
    {
      variant = "outline",
      size = "sm",
      type = "button",
      className,
      children,
      ...rest
    },
    ref,
  ) {
    const mapped = ACTION_VARIANT_MAP[variant];
    return (
      <Button
        ref={ref}
        type={type}
        variant={mapped.base}
        className={cn(
          "shrink-0",
          ACTION_SIZE_CLASS[size],
          mapped.extra,
          className,
        )}
        {...rest}
      >
        {children}
      </Button>
    );
  },
);
ActionButton.displayName = "ActionButton";

export type IconButtonSize = "xs" | "sm" | "md";
export type IconButtonVariant = "ghost" | "outline" | "subtle" | "corner";

const ICON_SIZE_CLASS: Record<IconButtonSize, string> = {
  xs: "size-6",
  sm: "size-7",
  md: "size-8",
};

const ICON_VARIANT_CLASS: Record<IconButtonVariant, string> = {
  ghost: "text-muted-foreground hover:bg-state-hover hover:text-foreground",
  outline:
    "border border-border bg-transparent text-muted-foreground hover:bg-state-hover hover:text-foreground",
  subtle:
    "border border-border/70 bg-background/60 text-muted-foreground hover:bg-state-hover hover:text-foreground",
  corner: "text-muted-foreground hover:bg-foreground/10 hover:text-foreground",
};

export interface IconButtonProps extends Omit<
  ComponentPropsWithoutRef<"button">,
  "title" | "children"
> {
  /** Accessible button name; also used as the tooltip unless `hint` overrides it. */
  label: string;
  /** Optional tooltip override; pass `null` to omit `<Hint>`. */
  hint?: ReactNode | null;
  hintSide?: "top" | "bottom" | "left" | "right";
  size?: IconButtonSize;
  variant?: IconButtonVariant;
  /** Expand hit target to 36px on coarse-pointer narrow screens. */
  coarseTouch?: boolean;
  children: ReactNode;
}

/**
 * Square icon-only button (24px `xs`, 28px `sm`, 32px `md`) with built-in
 * `<Hint>` tooltip and explicit `type="button"`.
 */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton(
    {
      label,
      hint,
      hintSide = "top",
      size = "xs",
      variant = "ghost",
      coarseTouch = false,
      type = "button",
      className,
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
          "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50",
          ICON_SIZE_CLASS[size],
          ICON_VARIANT_CLASS[variant],
          coarseTouch && "max-md:pointer-coarse:size-9",
          className,
        )}
      >
        {children}
      </button>
    );

    const tooltip = hint === undefined ? label : hint;
    if (tooltip === null || tooltip === false) return button;
    return (
      <Hint label={tooltip} side={hintSide}>
        {button}
      </Hint>
    );
  },
);
IconButton.displayName = "IconButton";

export interface TextButtonProps extends Omit<
  ComponentPropsWithoutRef<"button">,
  "title"
> {
  "data-ws-expand-anchor-toggle"?: string;
}

/** Quiet inline underlined text action button. */
export const TextButton = forwardRef<HTMLButtonElement, TextButtonProps>(
  function TextButton({ type = "button", className, children, ...rest }, ref) {
    return (
      <button
        ref={ref}
        type={type}
        {...rest}
        className={cn(
          "cursor-pointer rounded px-1 py-0.5 text-xs font-medium text-muted-foreground underline decoration-border underline-offset-2 transition-colors hover:text-foreground hover:decoration-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:no-underline disabled:opacity-50",
          className,
        )}
      >
        {children}
      </button>
    );
  },
);
TextButton.displayName = "TextButton";
