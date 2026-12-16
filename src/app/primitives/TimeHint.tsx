import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { Hint } from "../Hint.tsx";

/** Exact local date-time string for tooltip hints on relative timestamps. */
export function formatExactTime(ms: number): string {
  return new Date(ms).toLocaleString();
}

/**
 * Relative timestamp wrapped in a Workstreams `<Hint>` showing the exact local
 * date and time on hover/focus.
 */
export function TimeHint({
  at,
  text,
  label,
  side,
  className,
  ...rest
}: {
  at: number;
  text: string;
  /** Optional tooltip override; defaults to `formatExactTime(at)`. */
  label?: string;
  side?: "top" | "bottom" | "left" | "right";
  className?: string;
} & Omit<ComponentProps<"time">, "className" | "dateTime" | "children">) {
  return (
    <Hint label={label ?? formatExactTime(at)} side={side}>
      <time
        {...rest}
        dateTime={new Date(at).toISOString()}
        className={cn("tabular-nums", className)}
      >
        {text}
      </time>
    </Hint>
  );
}
