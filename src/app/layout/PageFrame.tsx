import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type PageFrameWidth = "reading" | "card" | "wide";

export interface PageFrameProps extends HTMLAttributes<HTMLDivElement> {
  /** Maximum inner width: "reading" (48rem / 768px), "card" (56rem / 896px), or "wide" (75rem / 1200px). */
  width?: PageFrameWidth;
  /** Classes forwarded to the centered inner content container. */
  innerClassName?: string;
  children: ReactNode;
}

/**
 * Standardized scrollable plugin page shell with an inline-size container,
 * centered canonical width, and responsive horizontal margins (20px -> 32px at 44rem+).
 */
export function PageFrame({
  width = "reading",
  className,
  innerClassName,
  children,
  ...rest
}: PageFrameProps) {
  return (
    <div
      {...rest}
      data-ws-page-frame=""
      className={cn("ws-page-scroll", className)}
    >
      <div
        data-ws-page-inner=""
        data-width={width === "reading" ? undefined : width}
        className={cn("ws-page-inner", innerClassName)}
      >
        {children}
      </div>
    </div>
  );
}
