import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type CountPillSize = "compact" | "roomy";
export type CountPillVariant = "pill" | "mono";

/**
 * The count of threads that need you, in the Needs input color.
 *
 * - `pill` (default): rounded-full badge for sidebar (`compact`) and Home
 *   group headers (`roomy`).
 * - `mono`: compact monospace attention counter (e.g. Home Up Next header).
 */
export function CountPill({
  size = "compact",
  variant = "pill",
  className,
  children,
  ...rest
}: {
  size?: CountPillSize;
  variant?: CountPillVariant;
  className?: string;
  children: ReactNode;
} & Omit<ComponentProps<"span">, "className" | "children">) {
  return (
    <span
      {...rest}
      className={cn(
        variant === "mono"
          ? "ws-needs-count"
          : [
              "ws-needs-input-pill rounded-full font-medium tabular-nums",
              size === "compact"
                ? "px-1.5 text-[11px]"
                : "px-2 text-xs leading-[1.375rem]",
            ],
        className,
      )}
    >
      {children}
    </span>
  );
}
