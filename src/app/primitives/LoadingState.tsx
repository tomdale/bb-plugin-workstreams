import type { ComponentProps } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

export type LoadingStateVariant = "inline" | "centered";

/** Standard quiet loading message for settings panels and async sections. */
export function LoadingState({
  label = "Loading…",
  variant = "inline",
  spinner = false,
  className,
  ...rest
}: {
  label?: string;
  variant?: LoadingStateVariant;
  /** Show an animated spinner beside the loading label. */
  spinner?: boolean;
  className?: string;
} & Omit<ComponentProps<"p">, "className" | "children">) {
  return (
    <p
      role="status"
      {...rest}
      className={cn(
        "m-0 text-xs text-muted-foreground",
        spinner && "flex items-center gap-2",
        variant === "centered" &&
          (spinner ? "justify-center py-8" : "py-8 text-center"),
        className,
      )}
    >
      {spinner ? (
        <Icon
          name="Spinner"
          aria-hidden
          className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
        />
      ) : null}
      <span>{label}</span>
    </p>
  );
}
