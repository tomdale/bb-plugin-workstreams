import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export type LoadingStateVariant = "inline" | "centered";

/** Standard quiet loading message for settings panels and async sections. */
export function LoadingState({
  label = "Loading…",
  variant = "inline",
  className,
  ...rest
}: {
  label?: string;
  variant?: LoadingStateVariant;
  className?: string;
} & Omit<ComponentProps<"p">, "className" | "children">) {
  return (
    <p
      role="status"
      {...rest}
      className={cn(
        "m-0 text-xs text-muted-foreground",
        variant === "centered" && "py-8 text-center",
        className,
      )}
    >
      {label}
    </p>
  );
}
