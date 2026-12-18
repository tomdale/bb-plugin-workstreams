import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type InlineErrorVariant = "inline" | "boxed";
export type InlineErrorSize = "xs" | "sm";

/**
 * Standard `role="alert"` error message for forms, panels, and settings rows.
 *
 * - `inline` (default): single-line or compact text in `--ws-failed-text`.
 * - `boxed`: tinted destructive callout box for dialog/form-level errors.
 */
export function InlineError({
  children,
  variant = "inline",
  size = "xs",
  className,
  ...rest
}: {
  children: ReactNode;
  variant?: InlineErrorVariant;
  size?: InlineErrorSize;
  className?: string;
} & Omit<ComponentProps<"p">, "className" | "children">) {
  return (
    <p
      role="alert"
      {...rest}
      className={cn(
        "m-0",
        size === "sm" ? "text-sm" : "text-xs",
        variant === "boxed"
          ? "rounded-md bg-destructive/10 p-2 text-(--ws-failed-text)"
          : "text-(--ws-failed-text)",
        className,
      )}
    >
      {children}
    </p>
  );
}
