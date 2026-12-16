import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type SurfacePadding = "none" | "compact" | "card";
export type SurfaceTone =
  "neutral" | "recessed" | "failed" | "blocked" | "needsInput" | "complete";
export type SurfaceElement = "div" | "section" | "article" | "aside";

export interface SurfaceProps extends HTMLAttributes<HTMLElement> {
  /** Paired X/Y inset: "compact" (12x8), "card" (16x12), or "none" for structured header/body/footer cards. */
  padding?: SurfacePadding;
  tone?: SurfaceTone;
  as?: SurfaceElement;
  children: ReactNode;
}

/**
 * Canonical bordered container using `--ws-radius-surface` (8px) and Workstreams
 * semantic tones. Reserve for interactive cards, disclosures, code/diff frames,
 * and grouped controls; avoid nesting one Surface inside another.
 */
export function Surface({
  padding = "none",
  tone = "neutral",
  as: Tag = "div",
  className,
  children,
  ...rest
}: SurfaceProps) {
  return (
    <Tag
      {...rest}
      data-ws-surface=""
      data-padding={padding === "none" ? undefined : padding}
      data-tone={tone === "neutral" ? undefined : tone}
      className={cn("ws-surface", className)}
    >
      {children}
    </Tag>
  );
}

export interface SurfaceBandProps extends HTMLAttributes<HTMLDivElement> {
  padding?: "compact" | "card";
  /** Renders the header band on the recessed surface background (`--surface-recessed`). */
  recessed?: boolean;
  children: ReactNode;
}

export function SurfaceHeader({
  padding = "card",
  recessed = false,
  className,
  children,
  ...rest
}: SurfaceBandProps) {
  return (
    <div
      {...rest}
      data-ws-surface-header=""
      data-padding={padding === "compact" ? "compact" : undefined}
      data-recessed={recessed ? "true" : undefined}
      className={cn("ws-surface-header", className)}
    >
      {children}
    </div>
  );
}

export function SurfaceBody({
  padding = "card",
  className,
  children,
  ...rest
}: SurfaceBandProps) {
  return (
    <div
      {...rest}
      data-ws-surface-body=""
      data-padding={padding === "compact" ? "compact" : undefined}
      className={cn("ws-surface-body", className)}
    >
      {children}
    </div>
  );
}

export function SurfaceFooter({
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { children: ReactNode }) {
  return (
    <div
      {...rest}
      data-ws-surface-footer=""
      className={cn("ws-surface-footer", className)}
    >
      {children}
    </div>
  );
}
