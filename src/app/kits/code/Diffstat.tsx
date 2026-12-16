import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/**
 * Tabular `+N −M` diffstat using canonical Unicode minus (`−`, U+2212) and
 * Workstreams semantic complete/failed text tokens.
 */
export function Diffstat({
  additions,
  deletions,
  showZero = false,
  className,
  ...rest
}: {
  additions: number;
  deletions: number;
  /** Render `+0` / `−0` even when a count is zero. */
  showZero?: boolean;
  className?: string;
} & Omit<ComponentProps<"span">, "className" | "children">) {
  const showAdd = showZero || additions > 0;
  const showDel = showZero || deletions > 0;
  if (!showAdd && !showDel) return null;

  return (
    <span
      {...rest}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums",
        className,
      )}
    >
      {showAdd ? (
        <span className="text-(--ws-complete-text)">+{additions}</span>
      ) : null}
      {showDel ? (
        <span className="text-(--ws-failed-text)">−{deletions}</span>
      ) : null}
    </span>
  );
}
