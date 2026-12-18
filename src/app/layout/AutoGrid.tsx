import type { CSSProperties, HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type AutoGridMin = "compact" | "default" | "wide";
export type AutoGridGap = "tight" | "element" | "block" | "group";

const MIN_WIDTH_TOKEN: Record<AutoGridMin, string> = {
  compact: "10rem",
  default: "13rem",
  wide: "18rem",
};

export interface AutoGridProps extends HTMLAttributes<HTMLElement> {
  /** Minimum track width before items wrap: "compact" (10rem), "default" (13rem), or "wide" (18rem). */
  minWidth?: AutoGridMin;
  gap?: AutoGridGap;
  as?: "div" | "ul";
  children: ReactNode;
}

/**
 * Responsive equal-column grid using `repeat(auto-fit, minmax(min(100%, minWidth), 1fr))`
 * so columns pack evenly without manual breakpoint math or narrow-pane overflow.
 */
export function AutoGrid({
  minWidth = "default",
  gap = "block",
  as: Tag = "div",
  className,
  style,
  children,
  ...rest
}: AutoGridProps) {
  const mergedStyle = {
    ...style,
    "--ws-grid-min": MIN_WIDTH_TOKEN[minWidth],
  } as CSSProperties;

  return (
    <Tag
      {...rest}
      data-ws-autogrid=""
      data-gap={gap === "block" ? undefined : gap}
      style={mergedStyle}
      className={cn("ws-autogrid", className)}
    >
      {children}
    </Tag>
  );
}
