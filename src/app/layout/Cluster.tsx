import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type ClusterGap = "micro" | "tight" | "element" | "block" | "group";
export type ClusterAlign = "center" | "start" | "baseline" | "stretch";
export type ClusterJustify = "start" | "between" | "end";
export type ClusterElement = "div" | "header" | "footer" | "nav" | "span";

export interface ClusterProps extends HTMLAttributes<HTMLElement> {
  /** Semantic gap between items. Defaults to "element" (8px). */
  gap?: ClusterGap;
  align?: ClusterAlign;
  justify?: ClusterJustify;
  wrap?: boolean;
  as?: ClusterElement;
  children: ReactNode;
}

/**
 * Horizontal row for controls, headers, metadata, and chip groups. Wraps by
 * default so narrow panes never force horizontal scrollbars.
 */
export function Cluster({
  gap = "element",
  align = "center",
  justify = "start",
  wrap = true,
  as: Tag = "div",
  className,
  children,
  ...rest
}: ClusterProps) {
  return (
    <Tag
      {...rest}
      data-ws-cluster=""
      data-gap={gap}
      data-align={align === "center" ? undefined : align}
      data-justify={justify === "start" ? undefined : justify}
      data-wrap={wrap ? undefined : "nowrap"}
      className={cn("ws-cluster", className)}
    >
      {children}
    </Tag>
  );
}
