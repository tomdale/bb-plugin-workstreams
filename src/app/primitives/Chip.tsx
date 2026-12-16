import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";

export type ChipVariant = "inline" | "bar";

export interface ChipProps extends Omit<
  ComponentPropsWithoutRef<"span">,
  "title"
> {
  variant?: ChipVariant;
  /** Optional semantic color CSS value assigned to `--ws-chip-tone`. */
  toneColor?: string;
  /** Optional data-tone attribute for theme-driven tone classes. */
  tone?: string;
  /** Leading icon rendered in the chip's tone color. */
  icon?: ReactNode;
  /** Cap width for inline prose usage so long labels stay scannable. */
  inline?: boolean;
}

/**
 * Unified inline or bar-level metadata chip powered by `--ws-chip-tone`.
 * Semantic wrappers (`PullRequestChip`, `ThreadChip`, `ShaChip`) compose on
 * top of `.ws-chip` so hover, focus, and coarse-pointer sizing stay aligned.
 */
export const Chip = forwardRef<HTMLSpanElement, ChipProps>(function Chip(
  {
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

  return (
    <span
      ref={ref}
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
