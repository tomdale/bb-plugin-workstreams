import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type SplitRatio = "50-50" | "60-40" | "sidebar";
export type SplitStackAt = "medium" | "wide";
export type SplitGap = "block" | "group" | "module";

export interface SplitProps extends HTMLAttributes<HTMLDivElement> {
  /** Column ratio once above `stackAt`: "50-50", "60-40" (1.15fr / 1fr), or "sidebar" (14rem / 1fr). */
  ratio?: SplitRatio;
  /** Container width where columns open side by side: "medium" (24rem) or "wide" (44rem). */
  stackAt?: SplitStackAt;
  gap?: SplitGap;
  children: ReactNode;
}

/**
 * Container-query two-column layout that measures its own inline width,
 * stacking cleanly to one column below `stackAt` ("medium" = 24rem, "wide" = 44rem).
 */
export function Split({
  ratio = "50-50",
  stackAt = "wide",
  gap = "group",
  className,
  children,
  ...rest
}: SplitProps) {
  return (
    <div className="ws-layout-container w-full">
      <div
        {...rest}
        data-ws-split=""
        data-ratio={ratio === "50-50" ? undefined : ratio}
        data-stack={stackAt}
        data-gap={gap === "group" ? undefined : gap}
        className={cn("ws-split", className)}
      >
        {children}
      </div>
    </div>
  );
}
