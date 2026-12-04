import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type StackGap =
  "micro" | "tight" | "element" | "block" | "group" | "module" | "section";

export type StackElement =
  "div" | "section" | "article" | "header" | "footer" | "ul" | "ol" | "aside";

export interface StackProps extends HTMLAttributes<HTMLElement> {
  /** Semantic vertical rhythm token from tokens.css. Defaults to "block" (12px). */
  gap?: StackGap;
  as?: StackElement;
  children: ReactNode;
}

/**
 * Vertical flow with semantic spacing tokens (`--ws-gap-*`) and `min-w-0` so
 * nested flex/grid children wrap cleanly instead of overflowing.
 */
export function Stack({
  gap = "block",
  as: Tag = "div",
  className,
  children,
  ...rest
}: StackProps) {
  return (
    <Tag
      {...rest}
      data-ws-stack=""
      data-gap={gap}
      className={cn("ws-stack", className)}
    >
      {children}
    </Tag>
  );
}
