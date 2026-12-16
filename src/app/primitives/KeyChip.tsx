import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type KeyChipVariant = "bordered" | "quiet" | "inverse";

/**
 * A keyboard shortcut keycap.
 *
 * - `bordered` (default): outlined keycap; hides under coarse pointers on
 *   phones unless `inline` is set.
 * - `quiet`: borderless shortcut hint placed inside a button or tooltip label.
 * - `inverse`: translucent keycap for high-contrast/accent button surfaces.
 */
export function KeyChip({
  children,
  bright = false,
  inline = false,
  variant = "bordered",
  className,
  ...rest
}: {
  children: ReactNode;
  /** The chip's key is the one that would act now (bordered variant). */
  bright?: boolean;
  /** Compact form for a sentence of shortcuts (bordered variant). */
  inline?: boolean;
  variant?: KeyChipVariant;
  className?: string;
} & Omit<ComponentPropsWithoutRef<"kbd">, "className" | "children">) {
  if (variant === "quiet") {
    return (
      <kbd
        aria-hidden={rest["aria-hidden"] ?? true}
        {...rest}
        className={cn(
          "ml-1.5 font-sans text-[11px] font-medium not-italic text-muted-foreground max-md:pointer-coarse:hidden",
          className,
        )}
      >
        {children}
      </kbd>
    );
  }

  if (variant === "inverse") {
    return (
      <kbd
        aria-hidden={rest["aria-hidden"] ?? true}
        {...rest}
        className={cn(
          "inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-sm border border-current/25 bg-current/10 px-1 font-sans text-[11px] font-medium not-italic leading-none text-current max-md:pointer-coarse:hidden",
          className,
        )}
      >
        {children}
      </kbd>
    );
  }

  return (
    <kbd
      {...rest}
      className={cn(
        inline
          ? "rounded-sm border border-border px-1 font-sans"
          : [
              "inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-sm border px-1 font-sans text-[11px] font-medium not-italic transition-colors max-md:pointer-coarse:hidden",
              bright
                ? "border-foreground/40 text-foreground"
                : "border-border text-muted-foreground",
            ],
        className,
      )}
    >
      {children}
    </kbd>
  );
}
