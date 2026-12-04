import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type MarkRowElement = "div" | "li" | "summary" | "button";

export interface MarkRowProps extends HTMLAttributes<HTMLElement> {
  /** Leading status glyph, step number, icon, or control placed in the 16px (18px coarse) track. */
  mark: ReactNode;
  /** Optional right-aligned metadata, chevron, or status word. */
  trailing?: ReactNode;
  /** Adds negative-margin hover bleed (-8px X, 8px padding) and `--ws-radius-control` hover fill. */
  interactive?: boolean;
  as?: MarkRowElement;
  children: ReactNode;
}

/**
 * Unified `[16px mark | minmax(0,1fr) body | optional auto trailing]` grid with
 * a 10px gutter. Scales the mark track to 18px on coarse-pointer phone layouts
 * automatically via `--ws-track-mark`.
 */
export function MarkRow({
  mark,
  trailing,
  interactive = false,
  as: Tag = "div",
  className,
  children,
  ...rest
}: MarkRowProps) {
  const buttonProps =
    Tag === "button" ? { type: "button" as const } : undefined;
  return (
    <Tag
      {...buttonProps}
      {...rest}
      data-ws-mark-row=""
      data-trailing={
        trailing !== undefined && trailing !== null ? "true" : undefined
      }
      data-interactive={interactive ? "true" : undefined}
      className={cn("ws-mark-row", className)}
    >
      <span className="ws-mark-row-mark">{mark}</span>
      <span className="ws-mark-row-body">{children}</span>
      {trailing !== undefined && trailing !== null ? (
        <span className="ws-mark-row-trailing">{trailing}</span>
      ) : null}
    </Tag>
  );
}
