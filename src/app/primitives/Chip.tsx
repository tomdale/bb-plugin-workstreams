import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "@/lib/utils";

export type ChipVariant = "inline" | "bar";

export interface ChipProps extends Omit<
  ComponentPropsWithoutRef<"span">,
  "title"
> {
  /** Merge chip styles and attributes onto the child element (e.g. `<UrlLink>` or `<button>`). */
  asChild?: boolean;
  variant?: ChipVariant;
  /** Optional semantic color CSS value assigned to `--ws-chip-tone`. */
  toneColor?: string;
  /** Optional data-tone attribute for theme-driven tone classes. */
  tone?: string;
  /** Leading icon rendered in the chip's tone color (ignored when `asChild` is true). */
  icon?: ReactNode;
  /** Cap width for inline prose usage so long labels stay scannable. */
  inline?: boolean;
}

/**
 * Unified inline or bar-level metadata chip powered by `--ws-chip-tone`.
 * Semantic wrappers (`PullRequestChip`, `ThreadChip`, `Sha`) compose on top of
 * `Chip` (with `asChild` for interactive links or buttons) so hover, focus,
 * and coarse-pointer sizing stay aligned.
 */
export const Chip = forwardRef<HTMLElement, ChipProps>(function Chip(
  {
    asChild = false,
    variant = "inline",
    toneColor,
    tone,
    icon,
    inline = false,
    className,
    style,
    children,
    ...rest
  },
  ref,
) {
  const mergedStyle: CSSProperties | undefined = toneColor
    ? ({ ...style, "--ws-chip-tone": toneColor } as CSSProperties)
    : style;

  if (asChild) {
    return (
      <Slot
        ref={ref}
        data-tone={tone}
        data-inline={inline ? "" : undefined}
        style={mergedStyle}
        className={cn(variant === "bar" ? "ws-chip-bar" : "ws-chip", className)}
        {...rest}
      >
        {children}
      </Slot>
    );
  }

  return (
    <span
      ref={ref as React.Ref<HTMLSpanElement>}
      data-tone={tone}
      data-inline={inline ? "" : undefined}
      style={mergedStyle}
      className={cn(variant === "bar" ? "ws-chip-bar" : "ws-chip", className)}
      {...rest}
    >
      {icon ? (
        <span className="ws-chip-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {children}
    </span>
  );
});
Chip.displayName = "Chip";
